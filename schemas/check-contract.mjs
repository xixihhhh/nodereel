// Trusted, fixed interpreter. No imports or expressions supplied by a pack.
import { parentPort, workerData as node } from "node:worker_threads";
import { isDeepStrictEqual } from "node:util";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
function matches(kind, value) {
  if (kind === "text" || kind === "subtitle") return typeof value === "string";
  if (kind === "table") return Array.isArray(value) && value.every(object);
  if (kind === "json" || kind === "timeline") return object(value);
  return object(value) && typeof value.mimeType === "string" && value.mimeType.startsWith(kind + "/") &&
    Number.isSafeInteger(value.byteSize) && value.byteSize >= 0 && typeof value.sha256 === "string" &&
    /^[a-f0-9]{64}$/.test(value.sha256);
}

function checkPorts(ports, values) {
  return Object.keys(ports).length === Object.keys(values).length && Object.entries(ports)
    .every(([id, kind]) => Object.hasOwn(values, id) && matches(kind, values[id]));
}

function check() {
  const inputs = Object.keys(node.inputs), outputs = Object.keys(node.outputs);
  if (outputs.length !== 1 || (node.operation === "concat" ? inputs.length < 2 : inputs.length !== 1)) {
    throw new Error("Wrong port count for the declared operation.");
  }
  if (node.operation === "identity") {
    if (node.inputs[inputs[0]] !== node.outputs[outputs[0]]) throw new Error("Identity needs matching types.");
  } else if (![...Object.values(node.inputs), ...Object.values(node.outputs)].every(type => type === "text")) {
    throw new Error("This operation requires text ports.");
  }
  for (const [i, fixture] of node.fixtures.entries()) {
    if (!checkPorts(node.inputs, fixture.inputs) || !checkPorts(node.outputs, fixture.expected)) {
      throw new Error(`Fixture ${i + 1} does not match the declared ports.`);
    }
    const args = inputs.map(name => fixture.inputs[name]);
    let result;
    switch (node.operation) {
      case "identity": result = args[0]; break;
      case "uppercase": result = args[0].toUpperCase(); break;
      case "concat": result = args.join(""); break;
      default: throw new Error("Unknown operation.");
    }
    if (!isDeepStrictEqual(result, fixture.expected[outputs[0]])) throw new Error(`Fixture ${i + 1} returned a different result.`);
  }
}

try { check(); parentPort.postMessage({ ok: true }); }
catch (error) { parentPort.postMessage({ ok: false, error: error.message }); }
