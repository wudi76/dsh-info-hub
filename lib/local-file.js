import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'

export async function revealLocalFile(file) {
  const windows = process.platform === 'win32'
  const mac = process.platform === 'darwin'
  const opener = windows ? join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe') : mac ? 'open' : 'xdg-open'
  const args = windows ? [`/select,"${file}"`] : mac ? ['-R', file] : [dirname(file)]
  await new Promise((resolve, reject) => {
    const child = spawn(opener, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: windows })
    child.once('error', (error) => reject(new Error('无法打开文件所在的文件夹', { cause: error })))
    child.once('spawn', () => { child.unref(); resolve() })
  })
}
