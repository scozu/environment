// Small helpers shared by the pools and the report.
import { execFile } from "node:child_process"

/** Runs a command with a hard timeout and returns stdout. Empty output or a non-zero exit throws. */
export function runCommand(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 1 << 26,
        env: { ...process.env, USER: process.env.USER || "" },
      },
      (error, stdout) => {
        if (error) return reject(error)
        const text = String(stdout).trim()
        if (!text) return reject(new Error(`${command} produced no output`))
        resolve(text)
      },
    )
  })
}
