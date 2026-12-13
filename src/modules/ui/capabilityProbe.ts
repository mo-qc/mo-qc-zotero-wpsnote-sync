export type ProbeState = "untested" | "checking" | "ready" | "failed";

export function createCapabilityProbe(render: (state: ProbeState) => void) {
  let revision = 0;
  render("untested");
  return {
    invalidate() {
      revision++;
      render("untested");
    },
    begin() {
      const current = ++revision;
      render("checking");
      return (state: "ready" | "failed") => {
        if (current !== revision) return false;
        ++revision;
        render(state);
        return true;
      };
    },
  };
}
