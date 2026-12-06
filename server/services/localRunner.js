import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const MAX_OUTPUT_BYTES = 256 * 1024;
const DEFAULT_RUN_TIMEOUT_MS = 3000;
const COMPILE_TIMEOUT_MS = 12000;

const COMPILER_SEARCH_DIRS = [
  'C:\\msys64\\ucrt64\\bin',
  'C:\\msys64\\mingw64\\bin',
  'C:\\msys64\\clang64\\bin',
  'C:\\MinGW\\bin',
  'C:\\TDM-GCC-64\\bin'
];

function findCompilerBinary(binaryName) {
  const exeName = process.platform === 'win32' ? `${binaryName}.exe` : binaryName;

  // 1. Check PATH first via `where` / `which`
  try {
    const checker = process.platform === 'win32' ? 'where.exe' : 'which';
    const res = spawnSync(checker, [binaryName], { encoding: 'utf8', timeout: 3000 });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (first && fs.existsSync(first)) return first;
    }
  } catch {
    // ignore
  }

  // 2. Check standard Windows MinGW / MSYS2 install dirs
  for (const dir of COMPILER_SEARCH_DIRS) {
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) return candidate;
  }

  return null;
}

function resolveLanguageSpec(languageName = 'C17') {
  const name = String(languageName || 'C17').toLowerCase();
  const isCpp = name.includes('c++') || name.includes('cpp') || name.includes('g++');

  if (isCpp) {
    let std = 'c++17';
    if (name.includes('23')) std = 'c++23';
    else if (name.includes('20')) std = 'c++20';
    else if (name.includes('11')) std = 'c++11';
    else if (name.includes('14')) std = 'c++14';
    return { binary: 'g++', ext: '.cpp', std, isCpp: true };
  }

  let std = 'c17';
  if (name.includes('23')) std = 'c23';
  else if (name.includes('11')) std = 'c11';
  else if (name.includes('99')) std = 'c99';
  return { binary: 'gcc', ext: '.c', std, isCpp: false };
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { timeout: 3000 });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch {
    // ignore
  }
}

function runProcessWithLimits(exePath, args, { stdin = '', timeoutMs = DEFAULT_RUN_TIMEOUT_MS, env, cwd } = {}) {
  return new Promise((resolve) => {
    const startMs = Date.now();
    let stdoutBufs = [];
    let stderrBufs = [];
    let stdoutLen = 0;
    let stderrLen = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;
    let settled = false;

    const child = spawn(exePath, args, {
      cwd,
      env,
      windowsHide: true
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child.pid);
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdoutLen < MAX_OUTPUT_BYTES) {
        const take = chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutLen);
        stdoutBufs.push(take);
        stdoutLen += take.length;
      } else {
        stdoutTruncated = true;
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderrLen < MAX_OUTPUT_BYTES) {
        const take = chunk.subarray(0, MAX_OUTPUT_BYTES - stderrLen);
        stderrBufs.push(take);
        stderrLen += take.length;
      } else {
        stderrTruncated = true;
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exitCode: -1,
        stdout: '',
        stderr: err.message,
        timedOut: false,
        durationMs: Date.now() - startMs
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let stdout = Buffer.concat(stdoutBufs).toString('utf8');
      let stderr = Buffer.concat(stderrBufs).toString('utf8');
      if (stdoutTruncated) stdout += '\n...[输出超过 256KB 已截断]';
      if (stderrTruncated) stderr += '\n...[错误输出超过 256KB 已截断]';
      resolve({
        exitCode: code ?? (timedOut ? -1 : 0),
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - startMs
      });
    });

    if (stdin !== undefined && stdin !== null) {
      child.stdin.on('error', () => {});
      child.stdin.end(String(stdin));
    }
  });
}

function normalizeOjOutput(str) {
  return String(str || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');
}

async function compileCode(code, languageName) {
  const spec = resolveLanguageSpec(languageName);
  const compilerPath = findCompilerBinary(spec.binary);
  if (!compilerPath) {
    throw new Error(`未在本机找到 ${spec.binary} 编译器，请确认已安装 GCC/MinGW 并加入 PATH`);
  }

  const compilerBinDir = path.dirname(compilerPath);
  const runEnv = {
    ...process.env,
    PATH: `${compilerBinDir}${path.delimiter}${process.env.PATH || ''}`
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nju-ide-'));
  const srcPath = path.join(tmpDir, `main${spec.ext}`);
  const outPath = path.join(tmpDir, process.platform === 'win32' ? 'main.exe' : 'main');
  fs.writeFileSync(srcPath, String(code || ''), 'utf8');

  const buildArgs = (std) => [
    `-std=${std}`,
    '-O2',
    '-Wall',
    '-Wextra',
    srcPath,
    '-o',
    outPath,
    ...(spec.isCpp ? [] : ['-lm'])
  ];

  let compileRes = await runProcessWithLimits(compilerPath, buildArgs(spec.std), {
    timeoutMs: COMPILE_TIMEOUT_MS,
    env: runEnv,
    cwd: tmpDir
  });

  // Fallback if local gcc doesn't recognize -std=c23 yet
  if (
    compileRes.exitCode !== 0 &&
    spec.std === 'c23' &&
    /unrecognized command-line option|invalid value.*c23/i.test(compileRes.stderr)
  ) {
    compileRes = await runProcessWithLimits(compilerPath, buildArgs('c17'), {
      timeoutMs: COMPILE_TIMEOUT_MS,
      env: runEnv,
      cwd: tmpDir
    });
  }

  // Clean temp path prefix from compiler diagnostics for readability
  const cleanedStderr = compileRes.stderr
    .replaceAll(srcPath, `main${spec.ext}`)
    .replaceAll(tmpDir + path.sep, '')
    .trim();

  return {
    compiled: compileRes.exitCode === 0 && fs.existsSync(outPath),
    compilerPath,
    compilerStderr: cleanedStderr,
    compileDurationMs: compileRes.durationMs,
    outPath,
    tmpDir,
    runEnv
  };
}

export function getCompilerStatus() {
  const gcc = findCompilerBinary('gcc');
  const gpp = findCompilerBinary('g++');
  return {
    available: Boolean(gcc || gpp),
    gcc: gcc || null,
    gpp: gpp || null
  };
}

export async function compileAndRun({ code, languageName = 'C17', stdin = '', timeoutMs = DEFAULT_RUN_TIMEOUT_MS }) {
  const ctx = await compileCode(code, languageName);
  try {
    if (!ctx.compiled) {
      return {
        compiled: false,
        compilerStderr: ctx.compilerStderr || '编译失败',
        compileDurationMs: ctx.compileDurationMs,
        stdout: '',
        stderr: '',
        exitCode: -1,
        timedOut: false,
        durationMs: 0
      };
    }

    const runRes = await runProcessWithLimits(ctx.outPath, [], {
      stdin,
      timeoutMs: Math.min(Math.max(Number(timeoutMs) || DEFAULT_RUN_TIMEOUT_MS, 500), 10000),
      env: ctx.runEnv,
      cwd: ctx.tmpDir
    });

    return {
      compiled: true,
      compilerStderr: ctx.compilerStderr,
      compileDurationMs: ctx.compileDurationMs,
      ...runRes
    };
  } finally {
    fs.rmSync(ctx.tmpDir, { recursive: true, force: true });
  }
}

export async function compileAndRunSamples({
  code,
  languageName = 'C17',
  samples = [],
  timeoutMs = DEFAULT_RUN_TIMEOUT_MS
}) {
  const ctx = await compileCode(code, languageName);
  try {
    if (!ctx.compiled) {
      return {
        compiled: false,
        compilerStderr: ctx.compilerStderr || '编译失败',
        compileDurationMs: ctx.compileDurationMs,
        passedCount: 0,
        totalCount: samples.length,
        results: []
      };
    }

    const results = [];
    let passedCount = 0;

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const runRes = await runProcessWithLimits(ctx.outPath, [], {
        stdin: s.input ?? '',
        timeoutMs: Math.min(Math.max(Number(timeoutMs) || DEFAULT_RUN_TIMEOUT_MS, 500), 10000),
        env: ctx.runEnv,
        cwd: ctx.tmpDir
      });

      const expectedNorm = normalizeOjOutput(s.output ?? '');
      const actualNorm = normalizeOjOutput(runRes.stdout);
      const passed = !runRes.timedOut && runRes.exitCode === 0 && expectedNorm === actualNorm;
      if (passed) passedCount++;

      results.push({
        number: s.number || i + 1,
        passed,
        expected: s.output ?? '',
        actual: runRes.stdout,
        stderr: runRes.stderr,
        exitCode: runRes.exitCode,
        timedOut: runRes.timedOut,
        durationMs: runRes.durationMs
      });
    }

    return {
      compiled: true,
      compilerStderr: ctx.compilerStderr,
      compileDurationMs: ctx.compileDurationMs,
      passedCount,
      totalCount: samples.length,
      results
    };
  } finally {
    fs.rmSync(ctx.tmpDir, { recursive: true, force: true });
  }
}
