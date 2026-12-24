// Assemble the readable plugin in a clean checkout, without generated assets.
import { readFileSync, writeFileSync } from "node:fs";
import { Script } from "node:vm";

const root = new URL("../", import.meta.url);
const sections = ["sections", "reading", "editor", "plugin"];
const code = sections.map(name => {
    const source = readFileSync(new URL("src/" + name + ".js", root), "utf8");
    return source.replace(/\r\n?/g, "\n").trimEnd();
}).join("\n\n") + "\n";

new Script(code, {filename: "main.js"});
writeFileSync(new URL("main.js", root), code);
