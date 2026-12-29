/**
 * Starter contents for created files — the house conventions live here so
 * every creation path (the file panel's ＋, the doc mode's new-doc) agrees.
 */

/** A blank canvas the viewer and the node editor both accept. */
export const SVG_TEMPLATE = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320"></svg>\n`;

/** Starter stylesheet, same conventions as il4.style. */
export function styleTemplate(stem: string): string {
  return (
    `// ${stem}.style — document formatting for ${stem}.md (Ink document stylesheet).\n` +
    `// Compiled to typst set/show rules applied AFTER the frontmatter preset.\n\n` +
    `page    { margin: 2cm, 2.5cm }\n` +
    `text    { font: "Yale 2024"; size: 10pt }\n` +
    `figure  { width: 50%; placement: right }\n`
  );
}
