"use strict";

// BEGIN SECTION PLAN
function inkHash(key) {
    let x = 2166136261;
    for (let i=0; i<key.length; i++) x = Math.imul(x ^ key.charCodeAt(i), 16777619);
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return (x ^ (x >>> 16)) >>> 0;
}

// Make a stable draw for each physical clipping. Check the preceding draw
// directly so virtualization and folding cannot change the spacing of marks.
function paperWear(seed, index) {
    const sample = n => inkHash(seed + "/" + n);
    const draw = sample(index), prev = sample(index - 1);
    const cup = (draw & 255) < 54 && (prev & 255) >= 54;
    const tear = ((draw >>> 8) & 255) < 70 && ((prev >>> 8) & 255) >= 70;
    const left = !!(draw & (1 << 16));
    const tornLeft = cup ? !left : !!(draw & (1 << 17));
    const details = ["crease","rust","blot","ghost","curl","pin"];
    const detail = draw >>> 24;
    const patina = !cup && !tear && detail < 78 && detail % 6 !== (prev >>> 24) % 6
        ? details[detail % 6] : null;
    return {
        cup: cup ? (left ? "l" : "r") + (1 + ((draw >>> 18) & 1)) : null,
        tear: tear ? (tornLeft ? "l" : "r") + (1 + ((draw >>> 19) & 1)) : null,
        patina,
        flip: patina && left ? "yes" : null,
        // Alternate two lighter and two darker stocks across the cut.
        stock: ((index + inkHash(seed + "/stock")) & 1) * 2 + ((draw >>> 20) & 1),
        tilt: index && ((draw >>> 21) & 3) === 0 ? (left ? "l" : "r") : null
    };
}

function accentChoice(seed, kind, text) {
    const bold = kind === "strong";
    if (!text || text.length > (bold ? 18 : 68) || /[\r\n]/.test(text) || !text.trim()) return null;
    const roll = inkHash(seed + "/" + kind + "/" + text) % 100;
    return bold ? (roll < 16 ? "circle" : null) : (roll < 28 ? "hand" : null);
}

// Use Obsidian's parsed block types. Frontmatter, Setext underlines,
// fenced code, quotes and embedded Markdown cannot create a cut by accident.
function articleStarts(headings, sections) {
    if (!sections?.some(s => s.type === "thematicBreak")) return headings;
    const starts = [];
    const afterBreak = new Set();
    for (let i = 0; i < sections.length; i++) {
        const { type, position } = sections[i];
        if (type !== "thematicBreak") continue;
        const next = sections[i + 1];
        if (next?.type === "thematicBreak") continue;
        // A heading directly after the cut already starts the next article.
        // Do not count it twice or choose a separate style for an empty block.
        if (next?.type === "heading") afterBreak.add(next.position.start.line);
        else starts.push({cut:true, position, level:7, heading:""});
    }
    for (const h of headings) {
        starts.push(afterBreak.has(h.position.start.line) ? {...h, afterBreak:true} : h);
    }
    return starts.sort((a,b) => a.position.start.line - b.position.start.line);
}

// Deterministic choices per heading path. The section's text, screen position,
// file name and fold state are deliberately absent from the random seed.
function sectionPlan(headings) {
    const stack = [];
    const repeats = new Map();
    const siblings = new Map();
    let previous, penultimate;
    return headings.map(({ heading, level, position, cut, afterBreak }) => {
        // Unheaded introductory text uses the default typography.
        if (!previous && (cut || afterBreak)) previous = { type:0, density:0, layout:0, body:0, print:0 };
        while (stack.length && stack.at(-1).level >= level) stack.pop();
        const parent = stack.at(-1)?.key || "";
        const base = parent + "\u001f" + level + ":" + heading.trim();
        const occurrence = repeats.get(base) || 0;
        repeats.set(base, occurrence + 1);
        const key = base + "\u001e" + occurrence;
        // A paper cut affects the layout, never the heading/folding tree.
        if (!cut) stack.push({level, key});

        let value = 2166136261;
        for (let i = 0; i < key.length; i++) value = Math.imul(value ^ key.charCodeAt(i), 16777619);
        const pick = (avoid, pool = [0, 1, 2]) => {
            value ^= value << 13;
            value ^= value >>> 17;
            value ^= value << 5;
            const options = pool.filter(n => !avoid.includes(n));
            return options[(value >>> 0) % options.length];
        };
        const peer = siblings.get(parent);
        const avoid = axis => {
            const recent = [previous?.[axis], peer?.last[axis]];
            const prior = peer?.before?.[axis];
            // Show the range of faces in the opening three articles, then
            // let each heading choose freely without cycling through 0,1,2.
            if (peer?.count === 2 && recent[0] === recent[1]) recent.push(prior);
            return recent;
        };
        const item = {
            line:position.start.line,
            type:pick(avoid("type")),
            density:pick([previous?.density]),
            layout:pick(avoid("layout"))
        };
        // Draw body text separately and last so existing headlines, sizes and
        // layouts stay intact. Mix serif and sans in every three sections.
        const serif = [0, 1, 2], sans = [3, 4];
        let pool = [...serif, ...sans];
        if (penultimate && (penultimate.body >= 3) === (previous.body >= 3)) {
            pool = previous.body >= 3 ? serif : sans;
        } else if (!penultimate && previous && (cut || afterBreak) && previous.body < 3) {
            pool = sans;
        }
        const recent = [previous?.body, penultimate?.body, peer?.last.body];
        item.body = pick(pool.some(n => !recent.includes(n)) ? recent : [previous?.body], pool);
        // A shared set of finer details for the prose and materials under
        // this heading. Draw last to preserve the existing type and layout.
        item.print = pick(avoid("print"));
        siblings.set(parent, { last:item, before:peer?.last, count:(peer?.count ?? 0) + 1 });
        penultimate = previous;
        previous = item;
        return item;
    });
}
// END SECTION PLAN
