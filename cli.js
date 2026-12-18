#!/usr/bin/env node
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { switches } from './index.js'

try {
  const args = process.argv.slice(2)
  let project
  if (args[0] === 'project') {
    args.shift()
    project = process.cwd()
    for (let dir = project; ; dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, '.git'))) {
        project = dir
        break
      }
      if (dir === path.dirname(dir)) break
    }
  }
  const message = await switches(os.homedir(), project).run(args.join(' '))
  console.log(message)
  if (message.startsWith('/') || message.startsWith('未找到')) process.exitCode = 2
} catch (error) {
  console.error('skill-switch:', error.message)
  process.exitCode = 1
}
