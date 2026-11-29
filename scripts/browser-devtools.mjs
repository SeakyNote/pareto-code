import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const timeoutMs = 10_000;

function start(command, args, stdio) {
  const child = spawn(command, args, { stdio });
  let stderr = "";
  let failure;
  child.stderr.setEncoding("utf8").on("data", chunk => {
    stderr = (stderr + chunk).slice(-4_000);
  });
  child.once("error", error => { failure = error; });
  const closed = new Promise(resolve => child.once("close", (code, signal) => {
    if (failure) {
      resolve(new Error(`无法启动 ${command}：${failure.message}`, { cause: failure }));
    } else {
      resolve(new Error(`${command} 已退出（${signal ?? code}）${stderr ? "\n" + stderr.trim() : ""}`));
    }
  }));
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    const force = setTimeout(() => child.kill("SIGKILL"), 1_000);
    await closed;
    clearTimeout(force);
  }
  return { child, closed, stop };
}

async function waitFor(read, description) {
  const deadline = Date.now() + timeoutMs;
  do {
    const result = await read();
    if (result) return result;
    await delay(25);
  } while (Date.now() < deadline);
  throw new Error(`等待${description}超时`);
}

export async function serveApp(directory) {
  const server = start("python3", [
    "-u", "-m", "http.server", "0", "--bind", "127.0.0.1", "--directory", directory,
  ], ["ignore", "pipe", "pipe"]);
  const stdout = server.child.stdout.setEncoding("utf8");
  let onOutput;
  let timer;
  try {
    const url = await new Promise((resolve, reject) => {
      let output = "";
      onOutput = chunk => {
        output += chunk;
        const address = output.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
        if (address) resolve(address);
      };
      stdout.on("data", onOutput);
      timer = setTimeout(() => reject(new Error("等待本机服务启动超时")), timeoutMs);
      void server.closed.then(reject);
    });
    return { url, stop: server.stop };
  } catch (error) {
    await server.stop();
    throw error;
  } finally {
    clearTimeout(timer);
    stdout.off("data", onOutput);
    stdout.resume();
  }
}

export async function openLocalPage(directory, url) {
  const executable = process.env.CHROMIUM || "chromium";
  const browser = start(executable, [
    "--headless", "--window-size=1280,900", "--no-first-run", "--no-proxy-server", "--disable-background-networking",
    "--disable-component-update", "--disable-sync", "--disable-dev-shm-usage",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--remote-debugging-pipe",
    `--user-data-dir=${join(directory, "chromium")}`, "about:blank",
  ], ["ignore", "ignore", "pipe", "pipe", "pipe"]);
  const commands = browser.child.stdio[3];
  const responses = browser.child.stdio[4];
  const pending = new Map();
  const blockedRequests = new Set();
  const loaded = new Set();
  let sessionId;
  let nextId = 0;
  let unread = "";
  let disconnected;

  function disconnect(error) {
    disconnected ??= error;
    for (const finish of pending.values()) finish(error);
  }
  void browser.closed.then(disconnect);
  commands.on("error", disconnect);
  responses.on("error", disconnect);

  function send(method, params = {}, targetSession = sessionId) {
    return new Promise((resolve, reject) => {
      if (disconnected) return reject(disconnected);
      const id = ++nextId;
      const timer = setTimeout(() => finish(new Error(`Chromium ${method} 超时`)), timeoutMs);
      function finish(error, result) {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(error);
        else resolve(result);
      }
      pending.set(id, finish);
      commands.write(JSON.stringify({ id, method, params, sessionId: targetSession ?? undefined }) + "\0");
    });
  }

  responses.setEncoding("utf8").on("data", chunk => {
    const messages = (unread + chunk).split("\0");
    unread = messages.pop();
    for (const data of messages) {
      const { id, error, result, method, params } = JSON.parse(data);
      if (id) {
        pending.get(id)?.(error && new Error(error.message), result);
      } else if (method === "Page.lifecycleEvent" && params.name === "load") {
        loaded.add(params.loaderId);
      } else if (method === "Fetch.requestPaused") {
        const { requestId, request } = params;
        const local = request.url.startsWith(url);
        if (!local) blockedRequests.add(request.url);
        const action = local ? send("Fetch.continueRequest", { requestId }) :
          send("Fetch.failRequest", { requestId, errorReason: "InternetDisconnected" });
        void action.catch(disconnect);
      }
    }
  });

  async function evaluate(fn, ...args) {
    const expression = `(${fn})(${args.map(arg => JSON.stringify(arg)).join(",")})`;
    const response = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (response.exceptionDetails) {
      const { exception, text } = response.exceptionDetails;
      throw new Error(exception?.description ?? text);
    }
    return response.result.value;
  }

  async function open(path = "") {
    const { loaderId, errorText } = await send("Page.navigate", { url: new URL(path, url).href });
    if (errorText) throw new Error(errorText);
    await waitFor(() => loaded.has(loaderId), "页面加载");
    await waitForResults();
  }

  async function reload() {
    async function currentDocument() {
      const { frameTree } = await send("Page.getFrameTree");
      return frameTree.frame.loaderId;
    }
    const previous = await currentDocument();
    await send("Page.reload", { ignoreCache: true, loaderId: previous });
    await waitFor(async () => {
      const current = await currentDocument();
      return current !== previous && loaded.has(current);
    }, "页面刷新");
    await waitForResults();
  }

  function waitForResults() {
    return waitFor(() => evaluate(() => {
      const status = document.querySelector("#status");
      return status && !status.textContent.startsWith("正在加载");
    }), "评测批次结果");
  }

  async function stop() {
    // Let Chromium stop its subprocesses before removing the profile and sockets.
    if (!disconnected) {
      await Promise.race([
        send("Browser.close", {}, null).then(() => browser.closed).catch(() => {}),
        delay(1_000, undefined, { ref: false }),
      ]);
    }
    await browser.stop();
  }

  try {
    const { product } = await send("Browser.getVersion");
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
    await send("Page.enable");
    await send("Page.setLifecycleEventsEnabled", { enabled: true });
    await send("Network.enable");
    await send("Network.setCacheDisabled", { cacheDisabled: true });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    return { evaluate, open, reload, send, blockedRequests, product, stop };
  } catch (error) {
    await stop();
    const exit = await browser.closed;
    if (error === exit) throw error;
    throw new Error(`${error.message}\n${exit.message}`, { cause: error });
  }
}
