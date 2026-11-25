export function reportAcceptanceFailure(acknowledged:boolean,detail:string):string {
  const reason=detail.trim().slice(0,240);
  return acknowledged
    ? `Firebase acknowledged this report, but its local save is pending. ${reason} Pending local revisions remain queued. Retry this inspection to recover the saved cloud report.`
    : `Report generated but not saved locally. ${reason} Existing records and the previous report remain available. Retry to save a report.`;
}
