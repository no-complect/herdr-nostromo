// Decode one entry from git status --porcelain=v1 -z --no-renames.
export function parseStatusEntry(entry) {
  const xy = entry.slice(0, 2);
  const fresh = xy === "??";
  const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
  let status = "M";
  if (conflict) status = "U";
  else if (xy.includes("D")) status = "D";
  else if (fresh || xy.includes("A")) status = "A";
  return {
    path: entry.slice(3),
    status,
    fresh,
  };
}
