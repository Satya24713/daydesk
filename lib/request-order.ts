/** Only the newest overlapping refresh may replace workspace data or errors. */
export function createLatestRequest() {
  let version = 0;
  return () => {
    const request = ++version;
    return () => request === version;
  };
}
