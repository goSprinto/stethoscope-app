// The ps:// links the instructions use. A ps:// link runs its text as a
// PowerShell command, and any script in the window can navigate to one, so only
// these exact names run (found in src/practices/instructions.en.yaml)
const POWERSHELL_TARGETS = ["wf.msc", "SystemPropertiesRemote", "services.msc", "gpedit.msc"];

// returns the allowed command for a ps:// link's text, or null
export function allowedPowershellTarget(text) {
  if (typeof text !== "string") return null;
  const wanted = text.trim().toLowerCase();
  return POWERSHELL_TARGETS.find((target) => target.toLowerCase() === wanted) || null;
}
