#!/usr/bin/env node
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { switches } from './index.js'

try {
  const args = process.argv.slice(2)
  let project
  if (args[0] === 'project') {
    args.shift()
    const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' })
    project = git.status === 0 ? git.stdout.trimEnd() : process.cwd()
  }
  const message = await switches(os.homedir(), project).run(args.join(' '))
  console.log(message)
  if (message.startsWith('/') || message.startsWith('未找到')) process.exitCode = 2
} catch (error) {
  console.error('skill-switch:', error.message)
  process.exitCode = 1
}
