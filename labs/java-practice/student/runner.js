"use strict";

(() => {
  const runtimeRoot = new URL("runtime/", document.currentScript.src);
  const runtimeFiles = ["jdk.zip", "runner.core.wasm", "runner.core2.wasm", "runner.core3.wasm"];
  const outputLimit = 10000;
  let binaries;
  let busy = false;

  async function loadRuntime() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 150000);
    try {
      return await Promise.all(runtimeFiles.map(async file => {
        const response = await fetch(new URL(file, runtimeRoot), {
          signal: controller.signal, mode: "same-origin", credentials: "omit"
        });
        if (!response.ok) throw new Error();
        return [file, new Uint8Array(await response.arrayBuffer())];
      }));
    } catch {
      controller.abort();
      binaries = undefined;
      throw new Error("Не удалось загрузить среду Java. Проверьте соединение и повторите запуск.");
    } finally {
      clearTimeout(timeout);
    }
  }

  function withInput(source, input) {
    // The browser JVM starts with closed stdin. Install input before Main's static fields
    // initialize, keeping source line numbers intact for compiler diagnostics.
    const masked = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
      literal => " ".repeat(literal.length));
    const mainClass = /\bclass\s+Main\b[^{};]*\{/.exec(masked);
    if (!mainClass) return source;
    const bytes = new TextEncoder().encode(input && !input.endsWith("\n") ? input + "\n" : input);
    if (bytes.length > 4096) throw new Error("Сократите входные данные до 4 КБ.");
    const signedBytes = Array.from(bytes, value => value > 127 ? value - 256 : value).join(",");
    const start = mainClass.index + mainClass[0].length;
    const stdin = " static { java.lang.System.setIn(new java.io.ByteArrayInputStream(new byte[]{" + signedBytes + "})); } ";
    return source.slice(0, start) + stdin + source.slice(start);
  }

  function execute(source, assets) {
    // Each run gets a fresh VM and virtual filesystem. Only immutable runtime assets
    // are reused across consecutive test cases.
    const worker = new Worker(new URL("runner.worker.js", runtimeRoot), {type: "module", credentials: "omit"});
    return new Promise(resolve => {
      let output = "";
      let timer;
      function finish(ok, message = "") {
        clearTimeout(timer);
        worker.terminate();
        resolve({ok, output: output + (output && message ? "\n" : "") + message});
      }
      function limitTime(ms) {
        clearTimeout(timer);
        timer = setTimeout(() => finish(false, "Время выполнения истекло. Проверьте условие цикла и повторите запуск."), ms);
      }
      limitTime(150000);
      worker.onerror = worker.onmessageerror = () => finish(false, "Браузер не смог запустить среду Java.");
      worker.onmessage = ({data}) => {
        if (data.type === "phase" && data.phase === "running") {
          limitTime(20000);
        } else if (data.type === "output") {
          const room = outputLimit - output.length;
          output += data.text.slice(0, room);
          if (data.text.length > room) finish(false, "Достигнут предел вывода.");
        } else if (data.type === "done") {
          finish((data.exitCode ?? 0) === 0);
        } else if (data.type === "error") {
          finish(false, data.reported && output ? "" : (data.message || "Ошибка Java."));
        }
      };
      try {
        worker.postMessage({assets, request: {
          id: 1, action: "run", language: "java", javaVersion: 21, className: "Main", source
        }});
      } catch {
        finish(false, "Не удалось передать программу в среду Java.");
      }
    });
  }

  async function run(source, input = "") {
    if (busy) return {ok: false, output: "Дождитесь окончания предыдущего запуска."};
    busy = true;
    try {
      if (source.length > 65536) throw new Error("Сократите размер Main.java до 65 536 символов.");
      const prepared = withInput(source, input);
      binaries ??= loadRuntime();
      return await execute(prepared, await binaries);
    } catch (error) {
      return {ok: false, output: error.message || "Не удалось запустить Java."};
    } finally {
      busy = false;
    }
  }

  window.studentJava = {run};
})();
