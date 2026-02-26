const fs = require("fs");
const path = require("path");
const { buildGraph } = require("./graph-lib");

function usage() {
  console.log("Usage: node backend/build-graph.js <input.ndjson> <output.json>");
}

function readEvents(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
}

function main() {
  const input = process.argv[2];
  const output = process.argv[3];
  if (!input || !output) {
    usage();
    process.exit(1);
  }

  const inputPath = path.resolve(process.cwd(), input);
  const outputPath = path.resolve(process.cwd(), output);
  const events = readEvents(inputPath);
  const graph = buildGraph(events);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(graph, null, 2), "utf8");

  console.log(`Built graph with ${graph.nodeCount} nodes, ${graph.edgeCount} edges`);
  console.log(`Output: ${outputPath}`);
}

main();

