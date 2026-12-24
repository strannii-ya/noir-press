"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const dir = path.resolve(__dirname, "..");
const main = path.join(dir, "main.js");
const source = fs.readFileSync(main, "utf8");
const styles = fs.readFileSync(path.join(dir, "styles.css"), "utf8");
const css = styles.replace(/\/\*[\s\S]*?\*\//g, "");

// Evaluate the actual packaged code in a fresh context. Don't reproduce its
// sampling logic in tests, and don't require a running app or a vault.
function load() {
    const sandbox = {
        module: {},
        require(id) {
            assert.equal(id, "obsidian");
            return {Plugin: class {}, PluginSettingTab: class {}, getLanguage: () => "ru"};
        }
    };
    return vm.runInNewContext(source + "\n;({paperWear, accentChoice})", sandbox, {filename: main});
}

test("New paper details are occasional, varied, and never piled on top of coffee or tears", t => {
    const {paperWear} = load();
    const kinds = ["crease", "rust", "blot", "ghost", "curl", "pin"];
    const seen = new Map(kinds.map(kind => [kind, 0]));
    const sides = new Set();
    let marked = 0, total = 0;
    for (let i = 0; i < 160; i++) {
        for (let index = 0; index < 64; index++) {
            const {patina, cup, tear, flip} = paperWear("Вечерний выпуск " + i, index);
            total++;
            assert.ok(flip === null || flip === "yes");
            if (patina === null) continue;
            assert.ok(seen.has(patina), "Unexpected paper detail " + patina);
            assert.equal(cup, null);
            assert.equal(tear, null);
            seen.set(patina, seen.get(patina) + 1);
            marked++;
            sides.add(flip);
        }
    }
    t.diagnostic(JSON.stringify({marked, total, counts: Object.fromEntries(seen)}));
    for (const [kind, count] of seen) assert.ok(count > 0, "Never saw " + kind);
    assert.ok(marked < total / 2, "Most clippings should be free of extra marks");
    assert.equal(sides.size, 2, "Expected both orientations");
});

for (const [kind, mark, limit] of [["strong", "circle", 18], ["em", "hand", 68]]) {
    test(kind + " uses its own occasional accent, stable after reordering and reloading", t => {
        const first = load(), again = load();
        const texts = ["Синий платок", "последний рейс", "03:17", "Ласточка", "ключ № 7"];
        const samples = Array.from({length: 2400}, (_, i) => {
            const args = ["Дело " + i, kind, texts[i % texts.length]];
            return {args, selected: first.accentChoice(...args)};
        });
        const marked = samples.filter(row => row.selected === mark).length;
        t.diagnostic(mark + " on " + marked + " of " + samples.length + " short phrases");
        assert.ok(marked > 0 && marked < samples.length, "Expected both plain and marked text");
        if (kind === "strong") assert.ok(marked < samples.length / 2, "Pencil circles should be occasional");
        for (const {args, selected} of samples.reverse()) {
            assert.ok(selected === null || selected === mark);
            again.accentChoice("Соседняя заметка", kind, "контроль");
            assert.equal(again.accentChoice(...args), selected);
        }
    });

    test(kind + " leaves long or multiline phrases alone, even at the length boundary", () => {
        const {accentChoice} = load();
        const skipped = ["а".repeat(limit + 1), "лишнее слово ".repeat(20), "два\nслова", "два\r\nслова"];
        for (let i = 0; i < 384; i++) {
            for (const text of skipped) assert.equal(accentChoice("Причал " + i, kind, text), null);
        }
    });
}

test("Packaged styles request no external resources", () => {
    assert.doesNotMatch(css, /@import\b/i);
    const urls = Array.from(css.matchAll(/\burl\s*\(\s*["']?([^"')\s]+)/gi), m => m[1]);
    assert.ok(urls.length > 0);
    for (const url of urls) {
        // SVG fills inside an encoded data URI may reference their own gradient.
        assert.ok(/^(?:data:(?:font|image)\/|(?:#|%23)[a-zA-Z][\w-]*$)/i.test(url), "Non-embedded CSS resource: " + url.slice(0, 60));
    }
});

test("The handwritten face is the local Caveat font, licensed and used in the output", () => {
    const font = fs.readFileSync(path.join(__dirname, "../fonts/Caveat.ttf"));
    const faces = Array.from(css.matchAll(/@font-face\s*\{([^}]+)\}/gi), m => m[1]);
    const face = faces.find(rule => rule.includes("base64," + font.toString("base64")));
    assert.ok(face, "Built font bytes do not match Caveat.ttf");
    const family = /font-family\s*:\s*["']?([^;"']+)/i.exec(face)?.[1].trim();
    assert.ok(family && css.replace(/@font-face\s*\{[^}]+\}/gi, "").includes(family), "Missing handwriting style");
    assert.ok(styles.includes(fs.readFileSync(path.join(__dirname, "../fonts/OFL-Caveat.txt"), "utf8").trim()), "Missing Caveat license");
});
