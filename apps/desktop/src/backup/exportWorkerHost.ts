import path from 'node:path'
import { Worker } from 'node:worker_threads'

/**
 * Запуск shiftExportWorker.js в окремому потоці: Excel для флешки й фото карток усередину знімка бази — важка
 * робота, вікно каси під неї не має завмирати. Винесено з externalBackup.ts 04.12.2026 (ним користується й fullArchive.ts).
 */
export function runExportWorker(data: Record<string, unknown>, timeoutMs: number, timeoutMessage: string, abortedMessage: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'shiftExportWorker.js'), { workerData: data })
    let result: unknown, failure: Error | undefined
    const timer = setTimeout(() => { failure = new Error(timeoutMessage); void worker.terminate() }, timeoutMs)
    worker.on('message', message => { if (message.error) failure = new Error(message.error); else result = message.result })
    worker.on('error', error => { failure = error })
    worker.on('exit', code => { clearTimeout(timer); if (failure || code !== 0 || !result) reject(failure ?? new Error(abortedMessage)); else resolve(result) })
  })
}
