// Loaded before electron-forge start (node --require): since forge 7.11.2 it listens for "rs" on stdin only
// when stdin is a terminal, and the runner's is a pipe. Marked as one, `ridestack.mjs restart` works again.
process.stdin.isTTY = true;
