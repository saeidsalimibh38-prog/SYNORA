import { readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const root = process.cwd();
const workerPath = path.join(root, "src", "worker.js");
const source = await readFile(workerPath, "utf8");
const marker = "let WEB_APP = ";

if (!source.includes(marker)) {
  throw new Error("Could not find the WEB_APP initializer in src/worker.js.");
}

// Import the real Worker module in Node, exposing only WEB_APP for this check.
// No fetch handler is called, so no provider or Cloudflare API request is made.
const instrumented = source.replace(marker, "export let WEB_APP = ") +
  "\nexport { WEB_APP as __SYNORA_WEB_APP_FOR_CHECK };\n";
const temporaryPath = path.join(root, `.synora-ui-check-${process.pid}.mjs`);

try {
  await writeFile(temporaryPath, instrumented, "utf8");
  const workerModule = await import(
    `${pathToFileURL(temporaryPath).href}?check=${process.pid}`
  );
  const html = workerModule.__SYNORA_WEB_APP_FOR_CHECK;

  if (typeof html !== "string" || !html.includes("</html>")) {
    throw new Error("WEB_APP did not produce a complete HTML document.");
  }

  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)];
  if (scripts.length === 0) {
    throw new Error("No script blocks were found in the generated WEB_APP page.");
  }

  let failed = false;
  scripts.forEach((match, index) => {
    try {
      new vm.Script(match[1], { filename: `WEB_APP script ${index + 1}.js` });
      console.log(`PASS: WEB_APP script ${index + 1} (${match[1].length} characters)`);
    } catch (error) {
      failed = true;
      const stack = String(error.stack || "");
      const frame = stack.split("\\n").find((line) => line.includes("WEB_APP script"));
      console.error(`FAIL: WEB_APP script ${index + 1}: ${error.message}`);
      if (frame) console.error(frame);
      console.error(`Script prefix: ${match[1].slice(0, 700).replace(/\\n/g, "[NL]")}`);
    }
  });

  if (failed) {
    process.exitCode = 1;
  } else {
    console.log(`All ${scripts.length} generated WEB_APP script blocks passed syntax checks.`);
  }
} finally {
  await unlink(temporaryPath).catch(() => {});
}
