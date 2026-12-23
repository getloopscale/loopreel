/**
 * Renders one language of a film page to an MP4 and prints the render's stats as one JSON line:
 * `tsx cli.ts <page> <output> [language] [workers]`. A remote machine runs the render with it.
 */
import { renderAuthoredFilm } from './authored'

const [page, output, language, workers] = process.argv.slice(2)
if (!page || !output) {
  console.error('usage: cli.ts <page> <output> [language] [workers]')
  process.exit(2)
}
const stats = await renderAuthoredFilm(page, output, {
  ...(language ? { language } : {}),
  ...(workers ? { workers: Number(workers) } : {}),
})
console.log(JSON.stringify(stats))
