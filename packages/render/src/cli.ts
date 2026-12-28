/**
 * Renders one language of a film page to an MP4 and prints the render's stats as one JSON line:
 * `tsx cli.ts <page> <output> [language] [workers] [supersample]`. A remote machine runs the
 * render with it.
 */
import { renderAuthoredFilm } from './authored'

const [page, output, language, workers, supersample] = process.argv.slice(2)
if (!page || !output || (supersample !== undefined && supersample !== '1' && supersample !== '2')) {
  console.error('usage: cli.ts <page> <output> [language] [workers] [supersample: 1 or 2]')
  process.exit(2)
}
const stats = await renderAuthoredFilm(page, output, {
  ...(language ? { language } : {}),
  ...(workers ? { workers: Number(workers) } : {}),
  ...(supersample === '2' ? { supersample: 2 } : {}),
})
console.log(JSON.stringify(stats))
