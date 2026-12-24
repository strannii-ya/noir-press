function setMark(el, key, value) {
    if (value == null) {
        if (el.dataset[key] !== undefined) delete el.dataset[key];
    } else if (el.dataset[key] !== String(value)) el.dataset[key] = String(value);
}

function decoratePaper(block, wear) {
    setMark(block,"npCup",wear?.cup);
    setMark(block,"npTear",wear?.tear);
    setMark(block,"npPatina",wear?.patina);
    setMark(block,"npFlip",wear?.flip);
    setMark(block,"npStock",wear?.stock);
    if (!wear?.cup && !wear?.tear && !wear?.patina) block.style?.removeProperty("--np-room");
}

// Keep the graphics on their own sheet, including when a heading is folded.
// The measured space constrains absolute decoration only, never the text flow.
function sizePaper(page) {
    const bounds = Array.from(page.querySelectorAll(":scope > :is(.mod-header,.el-hr,.mod-footer):not([hidden])"));
    const lengths = [];
    const sheet = page.getBoundingClientRect();
    const colors = [];
    // The paint layer follows the native columns, with each change in tint
    // hidden in the centre of a torn gap. No extra page wrappers are needed.
    let stock = page.dataset.npFirst ?? "0";
    for (const [i, block] of bounds.entries()) {
        const {npCup,npTear,npPatina,npStock} = block.dataset;
        const box = block.getBoundingClientRect();
        if (npStock && block.classList.contains("el-hr")) {
            const cut = Math.round(box.top + box.height/2 - sheet.top) + "px";
            colors.push("var(--np-stock-"+stock+") "+cut,"var(--np-stock-"+npStock+") "+cut);
        }
        if (npStock) stock = npStock;
        if (!npCup && !npTear && !npPatina) continue;
        const room = (bounds[i+1]?.getBoundingClientRect().top ?? sheet.bottom) - box.bottom;
        lengths.push([block, (room < 62 ? 0 : Math.floor(room))+"px"]);
    }
    if (!colors.length) colors.push("var(--np-stock-"+stock+")","var(--np-stock-"+stock+")");
    const wash = "linear-gradient(to bottom, "+colors.join(", ")+")";
    if (page.style.getPropertyValue("--np-wash") !== wash) page.style.setProperty("--np-wash",wash);
    for (const [block, room] of lengths) {
        if (block.style.getPropertyValue("--np-room") !== room) block.style.setProperty("--np-room",room);
    }
}

// Find the innermost heading at a source line even when earlier blocks
// are folded or are outside the virtualized portion of the reading pane.
function sectionAt(plan, line) {
    let lo = 0, hi = plan.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (plan[mid].line <= line) lo = mid + 1;
        else hi = mid;
    }
    return lo - 1;
}

function headingOf(block) {
    const tag = block.firstElementChild?.tagName;
    if (!/^H[1-6]$/.test(tag) || !block.classList.contains("el-" + tag.toLowerCase())) return null;
    const h = block.firstElementChild;
    return { level:Number(tag[1]), heading:h.dataset.heading ?? h.textContent.trim() };
}

// Anchor a single drop cap to the first prose paragraph in the source.
// Neither a collapsed section nor the virtual scroller may move it.
function leadParagraph(sections, source) {
    for (const {type, position} of sections ?? []) {
        if (type !== "paragraph") continue;
        const {start, end} = position;
        const text = source.slice(start.offset, end.offset).trim();
        if (!/^\p{L}/u.test(text)) continue;
        if (text.length < 65 || text.length > 520 || start.line !== end.line) return null;
        return {line:start.line, text};
    }
    return null;
}

function decorateBlock(block, variant) {
    if (!variant) {
        delete block.dataset.npType;
        delete block.dataset.npBody;
        delete block.dataset.npDensity;
        delete block.dataset.npLayout;
        delete block.dataset.npPrint;
        return;
    }
    for (const [key, number] of [["npType",variant.type],["npBody",variant.body],["npDensity",variant.density],["npLayout",variant.layout],["npPrint",variant.print]]) {
        const value = String(number);
        if (block.dataset[key] !== value) block.dataset[key] = value;
    }
}

// Never move an image out of its native paragraph. Obsidian owns its media
// viewer, width hint, lazy loading, links and virtualized block lifecycle.
function imagesOnly(p) {
    const pictures = [];
    for (const node of p.childNodes ?? []) {
        if (node.nodeType === 3 && !node.textContent.trim() || node.tagName === "BR") continue;
        if (node.tagName !== "IMG" && !node.classList?.contains("image-embed")) return [];
        pictures.push(node);
    }
    return pictures;
}

function decorateParagraphs(page, seed, wide) {
    const rows = new Map();
    for (const p of page.querySelectorAll(":scope > .el-p > p")) {
        const {npPrint,npBody,npLayout} = p.parentElement.dataset;
        const ink = npPrint == null ? seed : seed+"/"+npPrint+npBody+npLayout;
        const only = p.childNodes?.length === 1 ? p.firstElementChild : null;
        const italic = only?.tagName === "EM";
        const images = imagesOnly(p);
        const single = images.length === 1 ? images[0] :
            only?.classList.contains("image-embed") ? only : null;
        p.classList.toggle("np-italic",italic);
        p.classList.toggle("np-figure",!!single);
        const prose = !italic && !single && !images.length;
        const simple = prose && !p.querySelector("img,.internal-embed,code,br");
        p.classList.toggle("np-wide-text",wide && simple && p.textContent.length >= 330);
        p.classList.toggle("np-drop-cap",simple && p.parentElement.classList.contains("np-lead"));
        p.parentElement.classList.toggle("np-italic-row",italic);
        p.parentElement.classList.toggle("np-photo-row",!!single);
        p.parentElement.classList.toggle("np-prose",prose);
        p.parentElement.classList.toggle("np-illustrated",!!images.length || !!p.querySelector(".image-embed"));
        // The small change in density is confined to short text-only runs.
        const plain = !p.firstElementChild && p.textContent.length >= 45 && p.textContent.length < 330;
        p.classList.toggle("np-faded",plain && inkHash(ink+"/fade/"+p.textContent)%100 < 8);
        let circled = false, written = false;
        for (const el of p.querySelectorAll(":scope > strong, :scope > em")) {
            const bold = el.tagName === "STRONG";
            const skip = italic || el.firstElementChild || (bold ? circled : written);
            const accent = skip ? null : accentChoice(ink,bold ? "strong" : "em",el.textContent);
            setMark(el,"npAccent",accent);
            if (accent === "circle") circled = true;
            if (accent === "hand") written = true;
        }
        rows.set(p.parentElement,{p,single,count:images.length});
    }
    for (const [block,{p,single,count}] of rows) {
        const prev = single && rows.get(block.previousElementSibling)?.single;
        const next = single && rows.get(block.nextElementSibling)?.single;
        const film = count > 1 ? "row" : prev ? (next ? "middle" : "end") : next ? "start" : null;
        setMark(p,"npFilm",film);
        block.classList.toggle("np-film-row",!!film);
        let mount = null;
        if (single && !film) {
            const key = single.getAttribute?.("src") || single.getAttribute?.("alt") || "";
            const choice = block.dataset.npPrint ?? inkHash(seed + "/photo/" + key);
            mount = ["tape","corners","clip"][(Number(choice) + inkHash(seed+"/mount")) % 3];
        }
        setMark(p,"npMount",mount);
    }
}

// Inspect only native blocks already being painted. A change to a nested
// widget should never force selector invalidation across the whole vault.
function markMaterial(block) {
    const classes = block.classList;
    const list = classes.contains("el-ol") || classes.contains("el-ul");
    classes.toggle("np-short-list",list && !block.querySelector("li:nth-child(6)"));
    classes.toggle("np-plain-list",classes.contains("el-ol") && !block.querySelector(":scope > ol > .task-list-item"));
    classes.toggle("np-quote",classes.contains("el-blockquote") && !block.querySelector(":scope > blockquote > .callout"));
    classes.toggle("np-table",(classes.contains("el-table") || classes.contains("el-div")) && !!block.querySelector(":scope > table"));
}

// Some WebViews accept multicolumn declarations but do not lay out a
// full-width headline followed by two balanced columns. Test real geometry
// once per window in isolation. If the test fails, keep the single flow.
const columnLayouts = new WeakMap();
function columnSheet(doc) {
    const win = doc.defaultView;
    if (!doc.body || !win.CSSStyleSheet?.prototype.replaceSync || !doc.adoptedStyleSheets ||
        !win.CSS?.supports?.("(container-type:inline-size) and (width:1cqi) and (column-span:all) and (break-inside:avoid-column) and (break-after:avoid)")) return null;
    const host = doc.createElement("div");
    try {
        const shadow = host.attachShadow({mode:"closed"});
        const sheet = new win.CSSStyleSheet();
        sheet.replaceSync(`
            :host { position:fixed; top:0; left:0; visibility:hidden; pointer-events:none; }
            section { width:100px; column-count:2; column-gap:4px; column-rule:1px solid; }
            div { height:4px; break-inside:avoid-column; }
            div:first-child { column-span:all; }
        `);
        shadow.adoptedStyleSheets = [sheet];
        const page = shadow.appendChild(doc.createElement("section"));
        const [title, left, right] = Array.from({length:3}, () => page.appendChild(doc.createElement("div")));
        doc.body.appendChild(host);
        if (title.offsetWidth !== 100 || left.offsetWidth !== 48 || right.offsetWidth !== 48 ||
            left.offsetTop !== right.offsetTop || left.offsetTop <= title.offsetTop ||
            Math.abs(left.offsetLeft - right.offsetLeft) !== 52) return null;
        shadow.adoptedStyleSheets = [];
        sheet.replaceSync(`
            @container press (min-width: 760px) {
              .np-reader.np-columns.np-brief:not(.np-short) > .markdown-preview-view > .markdown-preview-sizer.np-complete,
              .np-reader.np-columns:not(.np-brief) > .markdown-preview-view > .markdown-preview-sizer > .el-p > p.np-wide-text {
                column-count:2;
                column-gap:var(--np-gap);
                column-rule:1px solid var(--np-shade);
              }
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer::before,
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > :is(
                .markdown-preview-pusher,.mod-header,.mod-footer,.el-h1,.el-hr,.el-pre,.el-table,.el-div,.el-h1 + .el-p.np-italic-row
              ) {column-span:all}
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > :is(.el-h2,.el-h3,.el-h4,.el-h5,.el-h6) {break-after:avoid}
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > :is(.el-blockquote,.np-illustrated,.np-short-list,.np-lead,.el-hr),
              .np-reader.np-columns.np-brief > .markdown-preview-view > .markdown-preview-sizer > .np-lead > p {break-inside:avoid-column}
            }
        `);
        return sheet;
    } catch {
        // A window can disappear while a secondary pane is being moved.
        return null;
    } finally {
        host.remove();
    }
}

// Only selected Reading panes with the option enabled share the sheet.
// Do not keep a window alive, or remove styles owned by other plugins.
function bindColumns(state, doc) {
    if (state.columnDoc === doc) return;
    if (state.columnDoc) {
        const old = state.columnDoc;
        const layout = columnLayouts.get(old);
        if (--layout.users === 0 && layout.sheet) {
            old.adoptedStyleSheets = old.adoptedStyleSheets.filter(sheet => sheet !== layout.sheet);
        }
    }
    state.columnDoc = doc;
    if (!doc) return;
    if (!columnLayouts.has(doc)) columnLayouts.set(doc,{sheet:columnSheet(doc),users:0});
    const layout = columnLayouts.get(doc);
    if (++layout.users === 1 && layout.sheet) doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, layout.sheet];
}
