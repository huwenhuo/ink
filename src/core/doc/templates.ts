/**
 * Starter contents for created files — the house conventions live here so
 * every creation path (the file panel's ＋, the doc mode's new-doc) agrees.
 */

/** A blank canvas the viewer and the node editor both accept. */
export const SVG_TEMPLATE = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320"></svg>\n`;

/**
 * Starter stylesheet, same conventions as il4.style. The slides variant
 * documents the deck's house style instead of the article's — every rule
 * commented out, so an untouched file compiles identically to no stylesheet
 * at all, and uncommenting one line is the whole customization story.
 */
export function styleTemplate(stem: string, kind: 'nature' | 'slides' = 'nature'): string {
  if (kind === 'slides') {
    return (
      `// ${stem}.style — slide formatting for ${stem}.md (Ink document stylesheet).\n` +
      `// Applied AFTER the slides preset, so these rules win over the house style:\n` +
      `// 16:9 slides, 20 pt Yale 2024 body; slide titles Yale 2024 bold, 24 pt,\n` +
      `// Yale blue, Title Case, top-left. Uncomment what you want to change —\n` +
      `// win. (The md frontmatter also takes \`title-case: off\` to keep your own\n` +
      `// capitalization in slide titles.)\n\n` +
      `// heading.level-1 { size: 28pt; color: #0F62FE; font: "Yale 2024" }\n` +
      `// heading.level-2 { size: 23pt }\n` +
      `// text { size: 20pt; font: "Yale 2024" }\n` +
      `// caption { size: 13pt }\n`
    );
  }
  return (
    `// ${stem}.style — document formatting for ${stem}.md (Ink document stylesheet).\n` +
    `// Compiled to typst set/show rules applied AFTER the frontmatter preset.\n\n` +
    `page    { margin: 2cm, 2.5cm }\n` +
    `text    { font: "Yale 2024"; size: 10pt }\n` +
    `figure  { width: 50%; placement: right }\n`
  );
}
