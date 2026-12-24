"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = path.join(__dirname, "../main.js");
const css = fs.readFileSync(path.join(__dirname, "../styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");

test("Edge-to-edge paper only applies to the selected phone reader in portrait", () => {
    const portrait = css.match(/@media\s*\(orientation:\s*portrait\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/);
    assert.ok(portrait);
    const rules = Array.from(portrait[1].matchAll(/([^{}]+)\{([^{}]+)\}/g));
    const scope = ".is-mobile.is-phone .np-reader > .markdown-preview-view";
    assert.deepEqual(rules.map(rule => rule[1].trim()), [
        scope, scope + " > .markdown-preview-sizer.markdown-preview-section"
    ]);
    assert.match(rules[0][2], /padding-inline:\s*0;/);
    assert.match(rules[1][2], /--np-pad:[^;]*var\(--file-margins-x\b/);
    for (const side of ["left", "right"]) {
        assert.ok(rules[1][2].includes("env(safe-area-inset-" + side));
    }
});

const {columnSheet, bindColumns, markMaterial} = vm.runInNewContext(
    fs.readFileSync(main, "utf8") + "\n;({columnSheet, bindColumns, markMaterial})",
    {module:{}, require:() => ({Plugin:class {}, PluginSettingTab:class {}})},
    {filename:main}
);

// Each window owns its sheet constructor. Supply measured boxes for the
// probe's headline, left column and right column without a browser engine.
function makeDocument() {
    const boxes = [
        {offsetWidth:100, offsetTop:0, offsetLeft:0},
        {offsetWidth:48, offsetTop:4, offsetLeft:0},
        {offsetWidth:48, offsetTop:4, offsetLeft:52}
    ];
    const hosts = new Set();
    return {
        boxes, hosts, probes:0, adoptedStyleSheets:[],
        defaultView:{
            CSS:{supports:() => true},
            CSSStyleSheet:class { replaceSync(text) { this.text = text; } }
        },
        body:{appendChild(host) { hosts.add(host); }},
        createElement(tag) {
            if (tag === "section") {
                let i = 0;
                return {appendChild(child) { return Object.assign(child, boxes[i++]); }};
            }
            return {
                attachShadow:() => {
                    this.probes++;
                    return {appendChild:child => child};
                },
                remove() { hosts.delete(this); }
            };
        }
    };
}

test("Missing stylesheet APIs or unsupported CSS leave the document untouched", () => {
    for (const disable of [
        doc => delete doc.adoptedStyleSheets,
        doc => delete doc.defaultView.CSSStyleSheet,
        doc => delete doc.defaultView.CSSStyleSheet.prototype.replaceSync,
        doc => delete doc.defaultView.CSS,
        doc => { doc.defaultView.CSS.supports = () => false; }
    ]) {
        const doc = makeDocument();
        disable(doc);
        const before = doc.adoptedStyleSheets;
        assert.equal(columnSheet(doc), null);
        assert.equal(doc.probes, 0);
        assert.equal(doc.adoptedStyleSheets, before);
    }
});

test("CSS support alone is insufficient if the heading or columns render incorrectly", () => {
    for (const [index, dimensions] of [[0,{offsetWidth:48}], [2,{offsetTop:8}], [2,{offsetLeft:0}]]) {
        const doc = makeDocument();
        Object.assign(doc.boxes[index], dimensions);
        bindColumns({}, doc);
        bindColumns({}, doc);
        assert.equal(doc.probes, 1);
        assert.equal(doc.hosts.size, 0);
        assert.equal(doc.adoptedStyleSheets.length, 0);
    }
});

test("A window closing during setup leaves no hidden probe or column sheet", () => {
    const doc = makeDocument();
    doc.body.appendChild = host => {
        doc.hosts.add(host);
        throw new Error("Window closed");
    };
    assert.equal(columnSheet(doc), null);
    assert.equal(doc.probes, 1);
    assert.equal(doc.hosts.size, 0);
});

test("Panes share one sheet until the last closes, preserving other plugins' sheets", () => {
    const doc = makeDocument(), first = {}, second = {};
    const existing = {name:"theme"}, addedLater = {name:"another plugin"};
    doc.adoptedStyleSheets.push(existing);
    bindColumns(first, doc);
    bindColumns(first, doc);
    bindColumns(second, doc);
    const sheet = doc.adoptedStyleSheets[1];
    assert.match(sheet.text, /\.np-reader\.np-columns/);
    assert.doesNotMatch(sheet.text, /:host/);
    assert.equal(doc.hosts.size, 0);
    doc.adoptedStyleSheets.push(addedLater);
    bindColumns(first, null);
    bindColumns(first, null);
    assert.deepEqual([...doc.adoptedStyleSheets], [existing, sheet, addedLater]);
    bindColumns(second, null);
    assert.deepEqual([...doc.adoptedStyleSheets], [existing, addedLater]);
    bindColumns(first, doc);
    assert.equal(doc.probes, 1);
    assert.equal(doc.adoptedStyleSheets.at(-1), sheet);
});

test("Moving a pane between windows uses each window's own stylesheet", () => {
    const main = makeDocument(), popout = makeDocument(), moving = {}, staying = {};
    bindColumns(staying, main);
    bindColumns(moving, main);
    bindColumns(moving, popout);
    assert.ok(main.adoptedStyleSheets[0] instanceof main.defaultView.CSSStyleSheet);
    assert.ok(popout.adoptedStyleSheets[0] instanceof popout.defaultView.CSSStyleSheet);
    bindColumns(moving, main);
    assert.equal(popout.adoptedStyleSheets.length, 0);
    assert.equal(main.adoptedStyleSheets.length, 1);
    bindColumns(staying, null);
    bindColumns(moving, null);
    assert.equal(main.adoptedStyleSheets.length, 0);
});

test("An ordered list loses its print treatments when edited into a long task list", () => {
    const classes = new Set(["el-ol"]);
    const matches = new Set();
    const block = {
        classList:{
            contains:key => classes.has(key),
            toggle:(key, enabled) => enabled ? classes.add(key) : classes.delete(key)
        },
        querySelector:selector => matches.has(selector)
    };
    markMaterial(block);
    assert.ok(classes.has("np-short-list") && classes.has("np-plain-list"));
    matches.add("li:nth-child(6)");
    matches.add(":scope > ol > .task-list-item");
    markMaterial(block);
    assert.deepEqual([...classes], ["el-ol"]);
});
