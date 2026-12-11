//! ridestack-winauth: Windows' own sign-ins for Ridestack's SQL explorer (src/main/sql/winauth.ts).
//!
//! It reads one JSON request per line on stdin and answers one JSON line on stdout:
//! - `{"op":"sspi","spn":"MSSQLSvc/db01.contoso.com:1433"}` starts an SSPI handshake with the
//!   Negotiate package (Kerberos, or NTLM when Kerberos can't) as this Windows session's account,
//!   and answers its first token; `{"op":"sspi","token":"<base64>"}` gives the server's token and
//!   answers the next. `done` says the handshake needs nothing more. One handshake per process.
//! - `{"op":"wam","clientId":"…","scope":"…","tenant":"…","username":"…"}` asks Windows' Web
//!   Account Manager, silently, for a token of the work account Windows is signed in with (or the
//!   one named), as Entra ID's Integrated authentication does.
//!
//! - `{"op":"accounts","clientId":"…"}` lists the work accounts Windows knows.
//!
//! Answers are `{"ok":true,…}` or `{"ok":false,"error":"…","code":"…"}`. Nothing is written to
//! disk, and nothing but these answers goes to stdout.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

fn main() {
    #[cfg(windows)]
    win::init();
    let stdin = io::stdin();
    let mut out = io::stdout().lock();
    #[cfg(windows)]
    let mut sspi: Option<win::Sspi> = None;
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let answer = match serde_json::from_str::<Value>(&line) {
            Err(_) => fail("Not a request.", "bad-request"),
            Ok(req) => {
                #[cfg(windows)]
                {
                    handle(&req, &mut sspi)
                }
                #[cfg(not(windows))]
                {
                    let _ = req;
                    fail("Windows' own sign-ins need Windows.", "unsupported")
                }
            }
        };
        if writeln!(out, "{answer}").is_err() || out.flush().is_err() {
            break;
        }
    }
}

fn fail(error: &str, code: &str) -> Value {
    json!({ "ok": false, "error": error, "code": code })
}

#[cfg(windows)]
fn handle(req: &Value, sspi: &mut Option<win::Sspi>) -> Value {
    let s = |k: &str| req.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match req.get("op").and_then(Value::as_str) {
        Some("sspi") => {
            let result = if let Some(spn) = req.get("spn").and_then(Value::as_str) {
                win::Sspi::start(spn).map(|(ctx, token, done)| {
                    *sspi = Some(ctx);
                    (token, done)
                })
            } else {
                let Ok(input) = STANDARD.decode(s("token")) else {
                    return fail("The server's token isn't Base64.", "bad-request");
                };
                match sspi.as_mut() {
                    None => Err("No handshake started.".to_string()),
                    Some(ctx) => ctx.next(&input),
                }
            };
            match result {
                Ok((token, done)) => json!({ "ok": true, "token": STANDARD.encode(token), "done": done }),
                Err(e) => fail(&e, "sspi"),
            }
        }
        Some("accounts") => match win::wam_accounts(&s("clientId"), &s("tenant")) {
            Ok(list) => json!({ "ok": true, "accounts": list }),
            Err(e) => fail(&e, "wam"),
        },
        Some("wam") => match win::wam_token(&s("clientId"), &s("scope"), &s("tenant"), &s("username")) {
            Ok((token, account)) => json!({ "ok": true, "token": token, "account": account }),
            Err((e, code)) => fail(&e, code),
        },
        _ => fail("Unknown request.", "bad-request"),
    }
}

#[cfg(windows)]
mod win {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Security::Authentication::Web::Core::{WebAuthenticationCoreManager, WebTokenRequest, WebTokenRequestStatus};
    use windows::Security::Credentials::WebAccount;
    use windows::Win32::Foundation::{SEC_E_OK, SEC_I_COMPLETE_AND_CONTINUE, SEC_I_COMPLETE_NEEDED, SEC_I_CONTINUE_NEEDED};
    use windows::Win32::Security::Authentication::Identity::{
        AcquireCredentialsHandleW, CompleteAuthToken, DeleteSecurityContext, FreeContextBuffer, FreeCredentialsHandle, InitializeSecurityContextW,
        ISC_REQ_ALLOCATE_MEMORY, ISC_REQ_CONNECTION, ISC_REQ_DELEGATE, ISC_REQ_MUTUAL_AUTH, SECBUFFER_TOKEN, SECBUFFER_VERSION, SECPKG_CRED_OUTBOUND,
        SECURITY_NATIVE_DREP, SecBuffer, SecBufferDesc,
    };
    use windows::Win32::Security::Credentials::SecHandle;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    pub fn init() {
        // Safety: the process's first call, before any WinRT object.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// One SSPI client context with the Negotiate package, as this Windows session's account.
    pub struct Sspi {
        cred: SecHandle,
        ctx: Option<SecHandle>,
        target: Vec<u16>,
    }

    impl Drop for Sspi {
        fn drop(&mut self) {
            // Safety: handles this struct acquired, released once.
            unsafe {
                if let Some(ctx) = self.ctx.take() {
                    let _ = DeleteSecurityContext(&ctx);
                }
                let _ = FreeCredentialsHandle(&self.cred);
            }
        }
    }

    impl Sspi {
        pub fn start(spn: &str) -> Result<(Sspi, Vec<u8>, bool), String> {
            let package = wide("Negotiate");
            let mut cred = SecHandle::default();
            // Safety: out-parameters owned here; no auth data: the current logon's credentials.
            unsafe {
                AcquireCredentialsHandleW(
                    PCWSTR::null(),
                    PCWSTR(package.as_ptr()),
                    SECPKG_CRED_OUTBOUND,
                    None,
                    None,
                    None,
                    None,
                    &mut cred,
                    None,
                )
                .map_err(|e| format!("Windows has no credentials for Negotiate: {}", e.message()))?;
            }
            let mut s = Sspi { cred, ctx: None, target: wide(spn) };
            let (token, done) = s.step(None)?;
            Ok((s, token, done))
        }

        pub fn next(&mut self, input: &[u8]) -> Result<(Vec<u8>, bool), String> {
            self.step(Some(input))
        }

        fn step(&mut self, input: Option<&[u8]>) -> Result<(Vec<u8>, bool), String> {
            let mut in_buf = SecBuffer { cbBuffer: 0, BufferType: SECBUFFER_TOKEN, pvBuffer: std::ptr::null_mut() };
            let mut in_copy: Vec<u8>;
            let in_desc;
            if let Some(data) = input {
                in_copy = data.to_vec();
                in_buf.cbBuffer = in_copy.len() as u32;
                in_buf.pvBuffer = in_copy.as_mut_ptr() as *mut _;
                in_desc = Some(SecBufferDesc { ulVersion: SECBUFFER_VERSION, cBuffers: 1, pBuffers: &mut in_buf });
            } else {
                in_desc = None;
            }
            let mut out_buf = SecBuffer { cbBuffer: 0, BufferType: SECBUFFER_TOKEN, pvBuffer: std::ptr::null_mut() };
            let mut out_desc = SecBufferDesc { ulVersion: SECBUFFER_VERSION, cBuffers: 1, pBuffers: &mut out_buf };
            let mut attrs = 0u32;
            let mut new_ctx = SecHandle::default();
            let flags = ISC_REQ_ALLOCATE_MEMORY | ISC_REQ_CONNECTION | ISC_REQ_MUTUAL_AUTH | ISC_REQ_DELEGATE;
            // Safety: buffers live for the call; SSPI allocates the output (ALLOCATE_MEMORY), freed below.
            let status = unsafe {
                InitializeSecurityContextW(
                    Some(&self.cred),
                    self.ctx.as_ref().map(|c| c as *const SecHandle),
                    Some(self.target.as_ptr()),
                    flags,
                    0,
                    SECURITY_NATIVE_DREP,
                    in_desc.as_ref().map(|d| d as *const SecBufferDesc),
                    0,
                    Some(&mut new_ctx),
                    Some(&mut out_desc),
                    &mut attrs,
                    None,
                )
            };
            if self.ctx.is_none() {
                self.ctx = Some(new_ctx);
            }
            if status == SEC_I_COMPLETE_NEEDED || status == SEC_I_COMPLETE_AND_CONTINUE {
                // Safety: the context just made, the output buffer it gave.
                unsafe {
                    let _ = CompleteAuthToken(self.ctx.as_ref().unwrap(), &out_desc);
                }
            }
            let token = if out_buf.pvBuffer.is_null() || out_buf.cbBuffer == 0 {
                Vec::new()
            } else {
                // Safety: SSPI gave cbBuffer bytes at pvBuffer; copied, then freed once.
                unsafe {
                    let bytes = std::slice::from_raw_parts(out_buf.pvBuffer as *const u8, out_buf.cbBuffer as usize).to_vec();
                    let _ = FreeContextBuffer(out_buf.pvBuffer);
                    bytes
                }
            };
            if status == SEC_E_OK || status == SEC_I_COMPLETE_NEEDED {
                Ok((token, true))
            } else if status == SEC_I_CONTINUE_NEEDED || status == SEC_I_COMPLETE_AND_CONTINUE {
                Ok((token, false))
            } else {
                Err(windows::core::Error::from_hresult(status).message().to_string())
            }
        }
    }

    /// A token from Windows' Web Account Manager, silently: the named work account, or Windows' default one.
    pub fn wam_token(client_id: &str, scope: &str, tenant: &str, username: &str) -> Result<(String, String), (String, &'static str)> {
        let werr = |e: windows::core::Error| (e.message().to_string(), "wam");
        let authority = if tenant.is_empty() { "organizations" } else { tenant };
        let provider = WebAuthenticationCoreManager::FindAccountProviderWithAuthorityAsync(&HSTRING::from("https://login.microsoft.com"), &HSTRING::from(authority))
            .and_then(|op| op.get())
            .map_err(werr)?;
        let request = WebTokenRequest::Create(&provider, &HSTRING::from(scope), &HSTRING::from(client_id)).map_err(werr)?;
        let props = request.Properties().map_err(werr)?;
        // The v2 endpoint's scopes, the authority given (MSAL's own use of the AAD WAM plugin).
        props.Insert(&HSTRING::from("wam_compat"), &HSTRING::from("2.0")).map_err(werr)?;
        props
            .Insert(&HSTRING::from("authority"), &HSTRING::from(format!("https://login.microsoftonline.com/{authority}")))
            .map_err(werr)?;
        let account = find_account(&provider, client_id, username).map_err(werr)?;
        if !username.is_empty() && account.is_none() {
            return Err((format!("Windows has no work account named {username}."), "no-account"));
        }
        let result = match &account {
            Some(a) => WebAuthenticationCoreManager::GetTokenSilentlyWithWebAccountAsync(&request, a),
            None => WebAuthenticationCoreManager::GetTokenSilentlyAsync(&request),
        }
        .and_then(|op| op.get())
        .map_err(werr)?;
        let status = result.ResponseStatus().map_err(werr)?;
        if status == WebTokenRequestStatus::Success {
            let data = result.ResponseData().map_err(werr)?;
            let first = data.GetAt(0).map_err(werr)?;
            let token = first.Token().map_err(werr)?.to_string();
            let who = first.WebAccount().and_then(|a| a.UserName()).map(|n| n.to_string()).unwrap_or_default();
            return Ok((token, who));
        }
        let detail = result
            .ResponseError()
            .ok()
            .map(|e| format!("{} (0x{:08X})", e.ErrorMessage().map(|m| m.to_string()).unwrap_or_default(), e.ErrorCode().unwrap_or(0)))
            .unwrap_or_default();
        Err(match status {
            WebTokenRequestStatus::UserInteractionRequired => (
                format!("Windows needs you to sign in again to this account before it can give a token silently. {detail}"),
                "interaction",
            ),
            WebTokenRequestStatus::AccountProviderNotAvailable => ("Windows' work account provider isn't available.".to_string(), "no-account"),
            WebTokenRequestStatus::AccountSwitch => ("Windows switched accounts: try again.".to_string(), "wam"),
            _ => (format!("Windows refused to give a token. {detail}"), if account.is_none() { "no-account" } else { "wam" }),
        })
    }

    /// The work accounts Windows knows for this app (Settings › Accounts › Access work or school).
    pub fn wam_accounts(client_id: &str, tenant: &str) -> Result<Vec<String>, String> {
        let authority = if tenant.is_empty() { "organizations" } else { tenant };
        let run = || -> windows::core::Result<Vec<String>> {
            let provider = WebAuthenticationCoreManager::FindAccountProviderWithAuthorityAsync(&HSTRING::from("https://login.microsoft.com"), &HSTRING::from(authority))?.get()?;
            let found = WebAuthenticationCoreManager::FindAllAccountsWithClientIdAsync(&provider, &HSTRING::from(client_id))?.get()?;
            let accounts = found.Accounts()?;
            let mut names = Vec::new();
            for i in 0..accounts.Size()? {
                names.push(accounts.GetAt(i)?.UserName()?.to_string());
            }
            Ok(names)
        };
        run().map_err(|e| e.message().to_string())
    }

    fn find_account(
        provider: &windows::Security::Credentials::WebAccountProvider,
        client_id: &str,
        username: &str,
    ) -> windows::core::Result<Option<WebAccount>> {
        let found = WebAuthenticationCoreManager::FindAllAccountsWithClientIdAsync(provider, &HSTRING::from(client_id))?.get()?;
        let accounts = found.Accounts()?;
        // No name: Windows' first work account (the default one asks for interaction when none is set).
        if username.is_empty() {
            return Ok(if accounts.Size()? > 0 { Some(accounts.GetAt(0)?) } else { None });
        }
        for i in 0..accounts.Size()? {
            let a = accounts.GetAt(i)?;
            if a.UserName()?.to_string().eq_ignore_ascii_case(username) {
                return Ok(Some(a));
            }
        }
        Ok(None)
    }

}
