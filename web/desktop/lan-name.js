// Answers "viochem.local" on the network (multicast DNS), so phones and computers on the same Wi-Fi
// reach this computer by name whatever address the router gave it.
//
// Each answer is worked out when the question arrives: it is this computer's address on the network
// the question came from. So moving to another router, or the Wi-Fi coming up after the app opened,
// needs no restart, and a phone is never sent an address it can't reach (a VPN's or a virtual
// adapter's). When this computer's addresses change, the new one is announced straight away, so
// phones that remembered the old one forget it.
const dgram = require("node:dgram");
const os = require("node:os");

const NAME = "viochem.local";
const GROUP = "224.0.0.251";
const PORT = 5353;
// Short, so a phone that cached the name checks again soon after this computer moves.
const TTL = 60;
// The "authoritative answer" flag of a DNS reply.
const AUTHORITATIVE = 1 << 10;

/** This computer's IPv4 addresses on its networks, with each network's mask. */
function lanAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const list of Object.values(ifaces)) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" && a.family !== 4) continue;
      if (a.internal || a.address.startsWith("169.254.")) continue;
      out.push({ address: a.address, netmask: a.netmask });
    }
  }
  return out;
}

const toInt = (ip) => ip.split(".").reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0);

/** Our address on the network `from` is on, or null when we share no network with it. */
function addressFor(from, addresses) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(from ?? "")) return null;
  const own = addresses.find((a) => a.address === from);
  if (own) return own.address;
  const ip = toInt(from);
  const hit = addresses.find((a) => {
    const mask = toInt(a.netmask);
    return (ip & mask) === (toInt(a.address) & mask);
  });
  return hit ? hit.address : null;
}

const asksForUs = (q) => q.name.toLowerCase() === NAME && (q.type === "A" || q.type === "ANY");
// A direct reply to a simple resolver keeps the record short-lived and without the "flush" mark, as multicast DNS asks.
const record = (address, direct = false) => ({ name: NAME, type: "A", class: "IN", ttl: direct ? 10 : TTL, flush: !direct, data: address });

/**
 * What to send back for a query that came from `from` (an address and port), or null.
 * `unicast` is true for a simple resolver that asked from a port other than 5353: it wants a
 * direct reply that repeats its question.
 */
function reply(query, from, addresses) {
  const questions = (query.questions ?? []).filter(asksForUs);
  if (!questions.length) return null;
  const address = addressFor(from.address, addresses);
  if (!address) return null;
  if (from.port !== PORT) {
    return { address, unicast: true, response: { id: query.id, type: "response", flags: AUTHORITATIVE, questions, answers: [record(address, true)] } };
  }
  return { address, unicast: false, response: { type: "response", flags: AUTHORITATIVE, answers: [record(address)] } };
}

/** Starts answering. Returns a function that stops it. */
function start({ log = console } = {}) {
  // Loaded here, so the answer logic above can be tested without the app's own packages installed.
  const packet = require("dns-packet");
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  const joined = new Set();
  let current = "";
  let timer = null;
  let stopped = false;

  /** Sends out of the network adapter that has `address`, so the answer reaches that network. */
  function send(response, address, to = { address: GROUP, port: PORT }) {
    if (stopped) return;
    const buf = packet.encode(response);
    try {
      socket.setMulticastInterface(address);
    } catch (e) {
      log.error("viochem.local: couldn't pick the network adapter", address, e.message);
    }
    socket.send(buf, 0, buf.length, to.port, to.address, (e) => e && log.error("viochem.local: couldn't answer", e.message));
  }

  function announce(addresses) {
    for (const a of addresses) send({ type: "response", flags: AUTHORITATIVE, answers: [record(a.address)] }, a.address);
  }

  /** Listens on every network this computer is on now, and announces when the addresses change. */
  function refresh() {
    const addresses = lanAddresses();
    for (const a of addresses) {
      if (joined.has(a.address)) continue;
      try {
        socket.addMembership(GROUP, a.address);
        joined.add(a.address);
      } catch (e) {
        log.error("viochem.local: couldn't listen on", a.address, e.message);
      }
    }
    const key = addresses.map((a) => a.address).sort().join(",");
    if (key !== current) {
      current = key;
      if (addresses.length) {
        log.log(`viochem.local: answering with ${key}`);
        // Twice, a second apart, as multicast DNS asks, in case the first is lost.
        announce(addresses);
        setTimeout(() => announce(lanAddresses()), 1000);
      }
    }
  }

  socket.on("message", (buf, from) => {
    let query;
    try {
      query = packet.decode(buf);
    } catch {
      return;
    }
    if (query.type !== "query") return;
    const r = reply(query, from, lanAddresses());
    if (r) send(r.response, r.address, r.unicast ? from : undefined);
  });
  socket.on("error", (e) => log.error("viochem.local:", e.message));
  socket.bind(PORT, () => {
    socket.setMulticastTTL(255);
    socket.setMulticastLoopback(true);
    refresh();
    timer = setInterval(refresh, 5000);
  });

  return () => {
    stopped = true;
    clearInterval(timer);
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  };
}

module.exports = { NAME, start, reply, addressFor, lanAddresses };
