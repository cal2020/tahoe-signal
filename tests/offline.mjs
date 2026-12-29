// Tests own their fixtures. Never fall through to a real feed or email service
// if a test leaves the worker's network transport unmocked.
globalThis.fetch=async()=>{throw new Error('Network disabled in tests. Supply a fetch fixture.')};
