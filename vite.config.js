
import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import ssiPlugin from './plugins/ssi.js'

function getHtmlFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const fullPath = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      if (['node_modules', 'dist', '.git'].includes(entry.name)) return []
      return getHtmlFiles(fullPath)
    }

    return entry.isFile() && entry.name.endsWith('.html')
      ? [fullPath]
      : []
  })
}

const root = import.meta.dirname

const input = Object.fromEntries(
  getHtmlFiles(root).map(file => [
    path.relative(root, file).replace(/\.html$/, ''),
    file
  ])
)

export default defineConfig({
  build: {
    rollupOptions: {
      input,
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]'
      }
    }
  },
  plugins: [
    ssiPlugin()
  ]
})
