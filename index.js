import crypto from "crypto";

function generateRandomIP() {
  return Array.from({ length: 4 }, () => Math.floor(Math.random() * 256)).join(".");
}

let nodes = ["Node-A", "Node-B", "Node-C"];

const nodeWeights = {
  "Node-A": 1,
  "Node-B": 2,
  "Node-C": 1,
};

const nodeHealth = {
  "Node-A": true,
  "Node-B": true,
  "Node-C": true,
};

const metrics = {
  totalRequests: 0,
  routedPerNode: {},
  fallbackRoutes: 0,
  degradedRoutes: 0,
  rejectedRequests: 0,
};

const VIRTUAL_NODES_PER_WEIGHT = 50;
const STALE_HEALTH_WINDOW_MS = 30_000;
const nodeLastHealthyAt = Object.fromEntries(nodes.map((node) => [node, Date.now()]));

function hashToNumber(value) {
  const hex = crypto.createHash("sha256").update(value).digest("hex").slice(0, 8);
  return parseInt(hex, 16);
}

function getHealthyNodes() {
  return nodes.filter((node) => nodeHealth[node] !== false);
}

function getRecentlyHealthyNodes(now = Date.now()) {
  return nodes.filter((node) => {
    const lastHealthyAt = nodeLastHealthyAt[node];
    if (!lastHealthyAt) {
      return false;
    }
    return now - lastHealthyAt <= STALE_HEALTH_WINDOW_MS;
  });
}

function buildHashRing(activeNodes) {
  const ring = [];

  for (const node of activeNodes) {
    const weight = Math.max(1, nodeWeights[node] || 1);
    const replicas = weight * VIRTUAL_NODES_PER_WEIGHT;

    for (let i = 0; i < replicas; i += 1) {
      const position = hashToNumber(`${node}#${i}`);
      ring.push({ position, node });
    }
  }

  ring.sort((a, b) => a.position - b.position);
  return ring;
}

function pickNodeFromRing(ip, ring) {
  if (ring.length === 0) {
    return null;
  }

  const ipHash = hashToNumber(ip);
  let left = 0;
  let right = ring.length - 1;
  let candidate = null;

  while (left <= right) {
    const mid = Math.floor((left + right) / 2);
    if (ring[mid].position >= ipHash) {
      candidate = ring[mid];
      right = mid - 1;
    } else {
      left = mid + 1;
    }
  }

  return (candidate || ring[0]).node;
}

function identifyNode(ip, selectedNode) {
  console.log(`Incoming IP: ${ip} -> Routed to: ${selectedNode}`);
}

function LoadBalancer(ip) {
  metrics.totalRequests += 1;

  const healthyNodes = getHealthyNodes();
  let activeNodes = healthyNodes;
  let mode = "healthy";

  if (activeNodes.length === 0) {
    activeNodes = getRecentlyHealthyNodes();
    metrics.fallbackRoutes += 1;
    if (activeNodes.length > 0) {
      mode = "degraded";
      metrics.degradedRoutes += 1;
    } else {
      mode = "unavailable";
      metrics.rejectedRequests += 1;
      console.log(`[RouteLog] request=${metrics.totalRequests} ip=${ip} status=503 reason=no_available_nodes`);
      return null;
    }
  }

  const ring = buildHashRing(activeNodes);
  const selectedNode = pickNodeFromRing(ip, ring);

  metrics.routedPerNode[selectedNode] = (metrics.routedPerNode[selectedNode] || 0) + 1;

  identifyNode(ip, selectedNode);

  console.log(
    `[RouteLog] request=${metrics.totalRequests} ip=${ip} node=${selectedNode} mode=${mode} activeNodes=${activeNodes.join(
      ","
    )}`
  );

  return selectedNode;
}

function setNodeHealth(node, isHealthy) {
  if (!nodes.includes(node)) {
    return;
  }
  nodeHealth[node] = Boolean(isHealthy);
  if (nodeHealth[node]) {
    nodeLastHealthyAt[node] = Date.now();
  }
}

function addNode(node, weight = 1) {
  if (!nodes.includes(node)) {
    nodes.push(node);
    nodeWeights[node] = Math.max(1, weight);
    nodeHealth[node] = true;
    nodeLastHealthyAt[node] = Date.now();
  }
}

function removeNode(node) {
  nodes = nodes.filter((n) => n !== node);
  delete nodeWeights[node];
  delete nodeHealth[node];
  delete nodeLastHealthyAt[node];
}

function expireAllRecentlyHealthy() {
  const staleTime = Date.now() - STALE_HEALTH_WINDOW_MS - 1;
  for (const node of nodes) {
    nodeLastHealthyAt[node] = staleTime;
  }
}

function simulateTraffic(requestCount = 5) {
  for (let i = 0; i < requestCount; i += 1) {
    const ip = generateRandomIP();
    LoadBalancer(ip);
  }
}

function printMetrics() {
  console.log("\n=== Metrics ===");
  console.log(`Total Requests: ${metrics.totalRequests}`);
  console.log(`Fallback Routes: ${metrics.fallbackRoutes}`);
  console.log(`Degraded Routes: ${metrics.degradedRoutes}`);
  console.log(`Rejected Requests (503): ${metrics.rejectedRequests}`);
  console.log("Routed Per Node:", metrics.routedPerNode);
}

simulateTraffic(10000);

const sampleIP = "192.168.1.77";
console.log(`\nConsistency check for IP ${sampleIP}:`);
console.log("First route:", LoadBalancer(sampleIP));
console.log("Second route:", LoadBalancer(sampleIP));

addNode("Node-D", 1);
console.log("\nAfter adding Node-D:");
console.log("Route:", LoadBalancer(sampleIP));

setNodeHealth("Node-B", false);
console.log("\nAfter marking Node-B unhealthy:");
console.log("Route:", LoadBalancer(sampleIP));

setNodeHealth("Node-A", false);
setNodeHealth("Node-C", false);
setNodeHealth("Node-D", false);
console.log("\nAfter marking all nodes unhealthy:");
console.log("Route:", LoadBalancer(sampleIP));

expireAllRecentlyHealthy();
console.log("\nAfter stale-window expiry with all nodes unhealthy:");
console.log("Route:", LoadBalancer(sampleIP));

printMetrics();
