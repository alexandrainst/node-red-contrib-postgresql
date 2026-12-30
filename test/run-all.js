#!/usr/bin/env node
/**
 * Runs every test/*.test.js file in its own Node process and reports an overall pass/fail summary.
 * New test files are discovered automatically, so no package.json update is needed to add a test.
 */

'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const testFiles = fs.readdirSync(__dirname)
	.filter((name) => name.endsWith('.test.js'))
	.sort()
	.map((name) => path.join(__dirname, name));

let failed = 0;
for (const file of testFiles) {
	const result = spawnSync(process.execPath, [file], { stdio: 'inherit' });
	if (result.error) {
		failed++;
		console.error(`✗ ${path.basename(file)}: ${result.error.message}`);
	} else if (result.status !== 0) {
		failed++;
	}
}

console.log(`\n${'='.repeat(50)}`);
console.log(`Test files completed: ${testFiles.length} total`);
console.log(`Passed: ${testFiles.length - failed}`);
console.log(`Failed: ${failed}`);
console.log('='.repeat(50));

process.exit(failed > 0 ? 1 : 0);
