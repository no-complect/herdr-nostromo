export function formatContactCode(code) {
  return code[0] + code.slice(1).padStart(2, "0");
}

export function agentThreadTitle(contact, terminal, space) {
  const normalize = (value) =>
    value
      ?.normalize()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");

  const folderName = (path) => path?.split("/").filter(Boolean).at(-1);
  const projects = new Set(
    [
      space?.name,
      folderName(space?.folder),
      folderName(contact.cwd),
      folderName(terminal?.cwd),
      folderName(terminal?.foreground?.cwd),
    ]
      .map(normalize)
      .filter(Boolean),
  );

  const clean = (value) => {
    if (typeof value !== "string") return "";
    return value
      .replace(/^[\s\u2800-\u28ff✳✻]+/u, "")
      .replace(/^\[\s*!\s*\]\s*Action Required\s*\|\s*/iu, "")
      .trim();
  };
  const caption = clean(terminal?.title);
  const agentCaption = clean(contact.agent.title);
  const codex = [contact.agent.app, contact.agent.program?.key].some((name) =>
    /^(codex|codex-cli)$/i.test(name ?? ""),
  );

  for (const title of [clean(terminal?.report?.title), caption, agentCaption]) {
    const divider = title.lastIndexOf(" | ");
    // Codex terminal captions can retain the project where the thread began.
    const codexCaption = codex && (title === caption || title === agentCaption);
    if (divider > 0 && (codexCaption || projects.has(normalize(title.slice(divider + 3))))) {
      return title.slice(0, divider).trimEnd();
    }
    if (title && !projects.has(normalize(title))) return title;
  }

  return contact.agent.program?.name || contact.code;
}
