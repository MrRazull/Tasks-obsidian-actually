/**
 * Reject stale list-item metadata that now points inside an example or comment.
 * The index is still authoritative for query writes. This is an extra veto, not
 * a Markdown parser. Also used for editor lines before a new task has an index.
 */
export function editableMarkdownLines(lines: string[], markdown: string): number[] {
    const matches: number[] = [];
    let fence = '';
    let commentEnd = '';
    let frontmatter = false;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const text = raw.replace(/^(?:\s*>\s*)+/, '').trimStart();
        if (i === 0 && raw.replace(/^\uFEFF/, '').trimEnd() === '---') {
            frontmatter = true;
            continue;
        }
        if (frontmatter) {
            if (/^(---|\.\.\.)\s*$/.test(raw)) frontmatter = false;
            continue;
        }
        if (fence) {
            if (
                text.startsWith(fence) &&
                text
                    .trimEnd()
                    .split('')
                    .every((ch) => ch === fence[0])
            )
                fence = '';
            continue;
        }
        if (!commentEnd) {
            const opening = /^(?:[-*+] |\d+[.)] )?\s*(\x60{3,}|~{3,})/.exec(text);
            if (opening) {
                fence = opening[1];
                continue;
            }
            if (raw === markdown) matches.push(i);
        }
        if (commentEnd || text.includes('%%') || text.includes('<!--')) {
            let from = 0;
            while (from < text.length) {
                if (commentEnd) {
                    const end = text.indexOf(commentEnd, from);
                    if (end < 0) break;
                    from = end + commentEnd.length;
                    commentEnd = '';
                } else {
                    const html = text.indexOf('<!--', from);
                    const obsidian = text.indexOf('%%', from);
                    if (html < 0 && obsidian < 0) break;
                    const firstHtml = html >= 0 && (obsidian < 0 || html < obsidian);
                    commentEnd = firstHtml ? '-->' : '%%';
                    from = firstHtml ? html + 4 : obsidian + 2;
                }
            }
        }
    }
    return matches;
}
