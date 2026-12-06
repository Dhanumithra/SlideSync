/**
 * Parses custom Markdown decks separated by `---` into structured slide objects.
 * Supports:
 *   # Heading / ## Heading -> slide title
 *   - item / * item -> bullets
 *   ```lang ... ``` -> optional code block
 *   Notes: ... or <!-- notes: ... --> -> private speaker notes (Phone Controller only)
 */
export function parseMarkdownDeck(markdownText) {
  if (typeof markdownText !== "string" || !markdownText.trim()) {
    return [];
  }

  const rawChunks = markdownText
    .replace(/\r\n/g, "\n")
    .split(/\n\s*---\s*\n/);

  const slides = [];

  for (let idx = 0; idx < rawChunks.length; idx++) {
    let chunk = rawChunks[idx].trim();
    if (!chunk) continue;

    let notes = "";

    // Extract HTML comment speaker notes: <!-- notes: ... -->
    chunk = chunk.replace(/<!--\s*notes:\s*([\s\S]*?)-->/gi, (_, noteBody) => {
      notes = [notes, noteBody.trim()].filter(Boolean).join("\n");
      return "";
    });

    // Extract explicit "Notes:" trailing block
    const notesBlockMatch = chunk.match(/\n(?:Notes|Speaker Notes):\s*([\s\S]+)$/i);
    if (notesBlockMatch) {
      notes = [notes, notesBlockMatch[1].trim()].filter(Boolean).join("\n");
      chunk = chunk.slice(0, notesBlockMatch.index).trim();
    }

    // Extract first fenced code block
    let code = "";
    const codeMatch = chunk.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
    if (codeMatch) {
      code = codeMatch[1].trimEnd();
      chunk = (chunk.slice(0, codeMatch.index) + chunk.slice(codeMatch.index + codeMatch[0].length)).trim();
    }

    const lines = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
    let title = `Slide ${slides.length + 1}`;
    let tag = "Custom Deck";
    const bullets = [];

    for (const line of lines) {
      if (line.startsWith("# ") || line.startsWith("## ")) {
        title = line.replace(/^#{1,2}\s+/, "").trim();
      } else if (line.startsWith("### ")) {
        tag = line.replace(/^###\s+/, "").trim();
      } else if (/^[-*+]\s+/.test(line)) {
        bullets.push(line.replace(/^[-*+]\s+/, "").trim());
      } else if (/^\d+\.\s+/.test(line)) {
        bullets.push(line.replace(/^\d+\.\s+/, "").trim());
      } else if (line.startsWith("> ")) {
        notes = [notes, line.replace(/^>\s+/, "").trim()].filter(Boolean).join("\n");
      } else {
        bullets.push(line);
      }
    }

    slides.push({
      id: `custom-${slides.length + 1}`,
      tag,
      title,
      bullets,
      ...(code ? { code } : {}),
      notes: notes || "",
    });
  }

  return slides;
}

export function deckToMarkdown(slides) {
  if (!Array.isArray(slides)) return "";
  return slides
    .map((slide) => {
      const parts = [`# ${slide.title || "Untitled Slide"}`];
      if (slide.tag) parts.push(`### ${slide.tag}`);
      if (Array.isArray(slide.bullets)) {
        for (const b of slide.bullets) {
          parts.push(`- ${b}`);
        }
      }
      if (slide.code) {
        parts.push("```js\n" + slide.code + "\n```");
      }
      if (slide.notes) {
        parts.push(`Notes: ${slide.notes}`);
      }
      return parts.join("\n\n");
    })
    .join("\n\n---\n\n");
}
