//! ridestack-mcp: the command AI assistants start to use Ridestack (MCP over stdio).
//!
//! The MCP server runs inside the Ridestack window (src/main/mcp). This relay
//! passes each JSON-RPC line between the assistant (stdin/stdout) and that
//! server (a named pipe on Windows, a Unix socket elsewhere), and holds no
//! state of its own beyond the session's `initialize`.
//!
//! While Ridestack is closed, or its AI access is off, the relay answers by
//! itself: one status tool, and every call says to open Ridestack. Once
//! Ridestack is reachable it replays the assistant's `initialize`, tells the
//! assistant that the tools changed, and relays from then on.
//!
//! stdout carries JSON-RPC only; anything else goes to stderr, which MCP
//! clients keep in their logs.

use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, WriteHalf};
use tokio::sync::mpsc;

/// Id of the `initialize` the relay replays to Ridestack; its answer is not passed on.
const REPLAY_ID: &str = "ridestack-relay-initialize";
/// How often to look for Ridestack again while it can't be reached.
const RETRY_EVERY: Duration = Duration::from_secs(3);

const NOT_READY: &str = "Ridestack is not open, or AI assistants are turned off in it. \
Ask the user to open Ridestack and turn on Settings › AI assistants, then try again. \
Do not ask for a connection string: Ridestack keeps them.";

#[cfg(windows)]
type AppStream = tokio::net::windows::named_pipe::NamedPipeClient;
#[cfg(unix)]
type AppStream = tokio::net::UnixStream;

enum Event {
    Client(Option<String>),
    App(u64, Option<String>),
}

struct Link {
    id: u64,
    writer: WriteHalf<AppStream>,
}

struct Config {
    endpoint: String,
    /// File holding the key Ridestack expects first on each connection (written at each start,
    /// readable by this user only): programs of other accounts or machines can't connect.
    key_file: String,
    /// `--channel`: the stand-in `initialize` answer declares Claude Code's channel capabilities,
    /// so a Claude Code session started before Ridestack still takes its standby requests later.
    channel: bool,
}

struct Relay {
    endpoint: String,
    key_file: String,
    channel: bool,
    out: mpsc::UnboundedSender<String>,
    events: mpsc::UnboundedSender<Event>,
    /// The assistant's `initialize`, replayed on each new link to Ridestack.
    initialize: Option<Value>,
    /// The assistant sent `notifications/initialized`.
    initialized: bool,
    link: Option<Link>,
    next_link: u64,
    /// Waiting for Ridestack's answer to the replayed `initialize`.
    replaying: bool,
    /// Assistant messages that arrived during the replay.
    queued: Vec<String>,
    /// Ids of the assistant's requests Ridestack has not answered yet.
    pending: HashSet<String>,
    last_attempt: Option<Instant>,
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let config = match parse_args() {
        Ok(Some(c)) => c,
        Ok(None) => return,
        Err(msg) => {
            eprintln!("ridestack-mcp: {msg}");
            std::process::exit(2);
        }
    };

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(line) = out_rx.recv().await {
            if stdout.write_all(line.as_bytes()).await.is_err()
                || stdout.write_all(b"\n").await.is_err()
                || stdout.flush().await.is_err()
            {
                break;
            }
        }
    });

    let (ev_tx, mut ev_rx) = mpsc::unbounded_channel::<Event>();
    let stdin_tx = ev_tx.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(tokio::io::stdin()).lines();
        loop {
            match lines.next_line().await {
                Ok(Some(line)) => {
                    if stdin_tx.send(Event::Client(Some(line))).is_err() {
                        break;
                    }
                }
                _ => {
                    let _ = stdin_tx.send(Event::Client(None));
                    break;
                }
            }
        }
    });

    let mut relay = Relay {
        endpoint: config.endpoint,
        key_file: config.key_file,
        channel: config.channel,
        out: out_tx,
        events: ev_tx,
        initialize: None,
        initialized: false,
        link: None,
        next_link: 0,
        replaying: false,
        queued: Vec::new(),
        pending: HashSet::new(),
        last_attempt: None,
    };

    let mut retry = tokio::time::interval(RETRY_EVERY);
    retry.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            ev = ev_rx.recv() => match ev {
                Some(Event::Client(Some(line))) => relay.from_client(line).await,
                Some(Event::Client(None)) | None => break,
                Some(Event::App(id, Some(line))) => relay.from_app(id, line).await,
                Some(Event::App(id, None)) => relay.app_closed(id),
            },
            _ = retry.tick() => {
                if relay.link.is_none() && relay.initialize.is_some() && relay.initialized {
                    relay.try_link().await;
                }
            }
        }
    }

    // The assistant went away: close the pipe, let stdout drain.
    relay.link = None;
    drop(relay);
    let _ = tokio::time::timeout(Duration::from_secs(1), writer).await;
}

/// `--endpoint <pipe name or socket path> --key-file <path> [--channel]`; `--version` prints and exits.
fn parse_args() -> Result<Option<Config>, String> {
    let mut args = std::env::args().skip(1);
    let mut endpoint = None;
    let mut key_file = None;
    let mut channel = false;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--endpoint" => endpoint = args.next(),
            "--key-file" => key_file = args.next(),
            "--channel" => channel = true,
            "--version" => {
                println!("ridestack-mcp {}", env!("CARGO_PKG_VERSION"));
                return Ok(None);
            }
            other => return Err(format!("unknown argument {other}")),
        }
    }
    const COPY: &str = "copy the command from Ridestack › Settings › AI assistants";
    let endpoint = endpoint.ok_or(format!("missing --endpoint ({COPY})"))?;
    let key_file = key_file.ok_or(format!("missing --key-file ({COPY})"))?;
    #[cfg(windows)]
    let endpoint = {
        if endpoint.is_empty() || endpoint.contains(['\\', '/']) {
            return Err("--endpoint must be a pipe name".into());
        }
        format!(r"\\.\pipe\{endpoint}")
    };
    Ok(Some(Config { endpoint, key_file, channel }))
}

/// The key Ridestack wrote at its last start, as the first line of a connection.
fn hello(key_file: &str) -> Option<String> {
    let key = std::fs::read_to_string(key_file).ok()?;
    let key = key.trim();
    if key.is_empty() || key.len() > 256 {
        return None;
    }
    Some(json!({ "ridestack": "relay", "version": env!("CARGO_PKG_VERSION"), "key": key }).to_string())
}

impl Relay {
    fn to_client(&self, msg: &Value) {
        let _ = self.out.send(msg.to_string());
    }

    async fn from_client(&mut self, line: String) {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            return;
        }
        let msg: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => {
                self.to_client(&json!({"jsonrpc": "2.0", "id": null,
                    "error": {"code": -32700, "message": "Parse error"}}));
                return;
            }
        };
        let method = msg.get("method").and_then(Value::as_str).map(str::to_owned);

        if method.as_deref() == Some("initialize") && msg.get("id").is_some() {
            self.initialize = Some(msg.clone());
            self.initialized = false;
            if self.link.is_none() {
                self.connect().await;
            }
            if self.link.is_some() && !self.replaying {
                self.forward(line, &msg).await;
            } else {
                self.answer_locally(&msg);
            }
            return;
        }
        if method.as_deref() == Some("notifications/initialized") {
            self.initialized = true;
        }

        if self.link.is_none() && self.initialized {
            let due = self.last_attempt.map_or(true, |t| t.elapsed() >= Duration::from_secs(1));
            if due {
                self.try_link().await;
            }
        }
        if self.replaying {
            self.queued.push(line.to_owned());
        } else if self.link.is_some() {
            self.forward(line, &msg).await;
        } else if method.is_some() {
            self.answer_locally(&msg);
        }
    }

    /// Passes a line to Ridestack, remembering requests so they can be failed if it goes away.
    async fn forward(&mut self, line: &str, msg: &Value) {
        if msg.get("method").is_some() {
            if let Some(id) = msg.get("id") {
                self.pending.insert(id.to_string());
            }
        }
        if !self.send_to_app(line).await {
            self.drop_link();
        }
    }

    async fn send_to_app(&mut self, line: &str) -> bool {
        let Some(link) = self.link.as_mut() else { return false };
        link.writer.write_all(line.as_bytes()).await.is_ok()
            && link.writer.write_all(b"\n").await.is_ok()
            && link.writer.flush().await.is_ok()
    }

    async fn from_app(&mut self, link_id: u64, line: String) {
        if self.link.as_ref().map(|l| l.id) != Some(link_id) {
            return;
        }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { return };
        if msg.get("method").is_none() {
            if let Some(id) = msg.get("id") {
                if id.as_str() == Some(REPLAY_ID) {
                    self.replay_done().await;
                    return;
                }
                self.pending.remove(&id.to_string());
            }
        }
        let _ = self.out.send(line);
    }

    async fn replay_done(&mut self) {
        self.replaying = false;
        let ok = self
            .send_to_app(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string())
            .await;
        if !ok {
            self.drop_link();
            return;
        }
        eprintln!("ridestack-mcp: connected to Ridestack");
        // The assistant may hold the stand-in tool and prompt lists: have it ask again.
        self.to_client(&json!({"jsonrpc": "2.0", "method": "notifications/tools/list_changed"}));
        self.to_client(&json!({"jsonrpc": "2.0", "method": "notifications/prompts/list_changed"}));
        for line in std::mem::take(&mut self.queued) {
            if let Ok(msg) = serde_json::from_str::<Value>(&line) {
                self.forward(&line, &msg).await;
                if self.link.is_none() {
                    break;
                }
            }
        }
    }

    /// Links to Ridestack and replays the session's `initialize` (later messages wait for it).
    async fn try_link(&mut self) {
        let Some(init) = self.initialize.clone() else { return };
        self.connect().await;
        if self.link.is_none() {
            return;
        }
        let mut replay = init;
        replay["id"] = json!(REPLAY_ID);
        self.replaying = true;
        if !self.send_to_app(&replay.to_string()).await {
            self.drop_link();
        }
    }

    async fn connect(&mut self) {
        self.last_attempt = Some(Instant::now());
        // No key: Ridestack never turned AI access on for this account.
        let Some(hello) = hello(&self.key_file) else { return };
        let stream = match open(&self.endpoint).await {
            Ok(s) => s,
            Err(_) => return,
        };
        let (reader, writer) = tokio::io::split(stream);
        self.next_link += 1;
        let id = self.next_link;
        let events = self.events.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(reader).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if events.send(Event::App(id, Some(line))).is_err() {
                    return;
                }
            }
            let _ = events.send(Event::App(id, None));
        });
        self.link = Some(Link { id, writer });
        // The key goes first: Ridestack drops a connection that doesn't start with it.
        if !self.send_to_app(&hello).await {
            self.link = None;
        }
    }

    fn app_closed(&mut self, link_id: u64) {
        if self.link.as_ref().map(|l| l.id) == Some(link_id) {
            eprintln!("ridestack-mcp: Ridestack closed the connection");
            self.drop_link();
        }
    }

    /// Forgets the link: unanswered requests fail, queued ones are answered here.
    fn drop_link(&mut self) {
        self.link = None;
        self.replaying = false;
        for id in std::mem::take(&mut self.pending) {
            if let Ok(id) = serde_json::from_str::<Value>(&id) {
                self.to_client(&json!({"jsonrpc": "2.0", "id": id,
                    "error": {"code": -32000, "message": "Ridestack closed, or its AI access was turned off, before answering."}}));
            }
        }
        for line in std::mem::take(&mut self.queued) {
            if let Ok(msg) = serde_json::from_str::<Value>(&line) {
                if msg.get("method").is_some() {
                    self.answer_locally(&msg);
                }
            }
        }
    }

    /// What the relay answers while Ridestack can't be reached.
    fn answer_locally(&self, msg: &Value) {
        let Some(id) = msg.get("id").cloned() else { return };
        let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
        let result = match method {
            "initialize" => {
                let version = msg
                    .pointer("/params/protocolVersion")
                    .cloned()
                    .unwrap_or(json!("2025-06-18"));
                let mut capabilities = json!({"tools": {"listChanged": true}, "prompts": {"listChanged": true}});
                if self.channel {
                    capabilities["experimental"] = json!({"claude/channel": {}, "claude/channel/permission": {}});
                }
                json!({
                    "protocolVersion": version,
                    "capabilities": capabilities,
                    "serverInfo": {"name": "ridestack", "version": env!("CARGO_PKG_VERSION")},
                    "instructions": NOT_READY,
                })
            }
            "ping" => json!({}),
            "tools/list" => json!({"tools": [{
                "name": "ridestack_status",
                "description": "Tells whether Ridestack is open with AI assistants turned on. Its other tools appear once it is.",
                "inputSchema": {"type": "object", "properties": {}},
            }]}),
            "tools/call" => json!({"content": [{"type": "text", "text": NOT_READY}], "isError": true}),
            // Ridestack's prompts come with it.
            "prompts/list" => json!({"prompts": []}),
            _ => {
                self.to_client(&json!({"jsonrpc": "2.0", "id": id,
                    "error": {"code": -32601, "message": "Method not found"}}));
                return;
            }
        };
        self.to_client(&json!({"jsonrpc": "2.0", "id": id, "result": result}));
    }
}

#[cfg(windows)]
async fn open(endpoint: &str) -> std::io::Result<AppStream> {
    use tokio::net::windows::named_pipe::ClientOptions;
    const ERROR_PIPE_BUSY: i32 = 231;
    let mut tries = 0;
    let client = loop {
        match ClientOptions::new().open(endpoint) {
            Ok(c) => break c,
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY) && tries < 20 => {
                tries += 1;
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            Err(e) => return Err(e),
        }
    };
    same_user::check(&client)?;
    Ok(client)
}

#[cfg(unix)]
async fn open(endpoint: &str) -> std::io::Result<AppStream> {
    // The socket sits in Ridestack's own data folder, readable by its user only.
    tokio::net::UnixStream::connect(endpoint).await
}

/// Pipe names are shared by every account and every process of the machine:
/// only talk to a Ridestack run by the same Windows user, at an integrity level
/// at least ours. A sandboxed (low-integrity) process of the same user that
/// took the name while Ridestack was closed is refused: it could otherwise feed
/// the assistant its own tools and results.
#[cfg(windows)]
mod same_user {
    use std::io;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{
        EqualSid, GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TokenIntegrityLevel, TokenUser,
        TOKEN_INFORMATION_CLASS, TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::System::Pipes::GetNamedPipeServerProcessId;
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    /// A process's user and integrity level, from its token.
    struct Identity {
        user: Vec<u64>,
        integrity: u32,
    }

    pub fn check(pipe: &impl AsRawHandle) -> io::Result<()> {
        unsafe {
            let mut pid = 0u32;
            if GetNamedPipeServerProcessId(pipe.as_raw_handle() as HANDLE, &mut pid) == 0 {
                return Err(io::Error::last_os_error());
            }
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return Err(io::Error::last_os_error());
            }
            let theirs = identity(process);
            CloseHandle(process);
            let theirs = theirs?;
            let mine = identity(GetCurrentProcess())?;
            if EqualSid(user_sid(&mine.user), user_sid(&theirs.user)) == 0 {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, "pipe owned by another user"));
            }
            if theirs.integrity < mine.integrity {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, "pipe owned by a lower-integrity process"));
            }
            Ok(())
        }
    }

    unsafe fn identity(process: HANDLE) -> io::Result<Identity> {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process, TOKEN_QUERY, &mut token) == 0 {
            return Err(io::Error::last_os_error());
        }
        let user = token_info(token, TokenUser);
        let label = token_info(token, TokenIntegrityLevel);
        CloseHandle(token);
        let (user, label) = (user?, label?);
        let sid = (*(label.as_ptr() as *const TOKEN_MANDATORY_LABEL)).Label.Sid;
        let count = *GetSidSubAuthorityCount(sid);
        if count == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "no integrity level"));
        }
        let integrity = *GetSidSubAuthority(sid, u32::from(count) - 1);
        Ok(Identity { user, integrity })
    }

    /// A token information block, in a buffer that also holds the SIDs it points to.
    unsafe fn token_info(token: HANDLE, class: TOKEN_INFORMATION_CLASS) -> io::Result<Vec<u64>> {
        let mut len = 0u32;
        GetTokenInformation(token, class, std::ptr::null_mut(), 0, &mut len);
        // u64 elements keep the structure aligned.
        let mut buf = vec![0u64; (len as usize).div_ceil(8)];
        if GetTokenInformation(token, class, buf.as_mut_ptr().cast(), len, &mut len) == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(buf)
    }

    unsafe fn user_sid(buf: &[u64]) -> *mut core::ffi::c_void {
        (*(buf.as_ptr() as *const TOKEN_USER)).User.Sid
    }
}
