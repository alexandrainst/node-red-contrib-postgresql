#!/usr/bin/env node
/**
 * Tests for the postgreSQLConfig node: migration of legacy flows.json user/password
 * values and env/global variable names into the credential store, and resolution
 * precedence (see https://github.com/alexandrainst/node-red-contrib-postgresql/issues/166).
 * Runs with plain Node.js, without Mocha, to avoid the dependency and requirements to newer Node.js.
 */

'use strict';

const assert = require('assert');
const registerPostgreSQLNode = require('../postgresql.js');

let passed = 0;
let failed = 0;

const BASE_CONFIG = {
	id: 'cfg1',
	type: 'postgreSQLConfig',
	name: 'db',
	host: '127.0.0.1',
	hostFieldType: 'str',
	port: 5432,
	portFieldType: 'num',
	database: 'db',
	databaseFieldType: 'str',
	ssl: false,
	sslFieldType: 'bool',
	applicationName: '',
	applicationNameType: 'str',
	max: 10,
	maxFieldType: 'num',
	idle: 1000,
	idleFieldType: 'num',
	connectionTimeout: 1000,
	connectionTimeoutFieldType: 'num',
};

/**
 * Loads the module with a minimal fake Node-RED runtime and constructs one
 * postgreSQLConfig node. options.credentials is what the runtime would have
 * loaded into node.credentials before the constructor runs.
 */
function createConfigNode(config, options) {
	const opts = options || {};
	const captured = { warnings: [], addCredentialsCalls: [] };
	let ConfigCtor;

	const RED = {
		nodes: {
			registerType: (name, ctor) => {
				if (name === 'postgreSQLConfig') {
					ConfigCtor = ctor;
				}
			},
			createNode: function (node) {
				const handlers = {};
				node.on = (evt, fn) => { handlers[evt] = fn; };
				node.status = () => {};
				node.error = () => {};
				node.warn = (msg) => { captured.warnings.push(msg); };
				node.id = config.id || BASE_CONFIG.id;
				if (opts.global) {
					node.context = () => ({
						global: {
							get: (key) => opts.global[key],
						},
					});
				}
				// Node-RED hydrates credentials before the node constructor runs
				if (opts.credentials) {
					node.credentials = opts.credentials;
				}
			},
			getNode: () => null,
		},
	};

	if (!opts.noAddCredentials) {
		RED.nodes.addCredentials = (id, creds) => {
			captured.addCredentialsCalls.push({ id: id, creds: creds });
		};
	}

	registerPostgreSQLNode(RED);
	const node = new ConfigCtor(config);
	return { node: node, captured: captured };
}

function setEnv(vars) {
	const saved = {};
	for (const key of Object.keys(vars)) {
		saved[key] = process.env[key];
		process.env[key] = vars[key];
	}
	return () => {
		for (const key of Object.keys(vars)) {
			if (saved[key] === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = saved[key];
			}
		}
	};
}

async function itAsync(description, testFn) {
	try {
		await testFn();
		console.log(`✓ ${description}`);
		passed++;
	} catch (error) {
		console.error(`✗ ${description}`);
		console.error(`  Error: ${error.message}`);
		failed++;
	}
}

async function runAsyncTests() {
	console.log('\nUser/password migration and resolution (issue #166)');

	await itAsync('Legacy env variable names are copied into credentials and resolve', async function () {
		const restore = setEnv({ MY_USER_ENV: 'madame', MY_PASSWORD_ENV: 'secret' });
		try {
			const { node, captured } = createConfigNode(Object.assign({}, BASE_CONFIG, {
				userFieldType: 'env',
				user: 'MY_USER_ENV',
				passwordFieldType: 'env',
				password: 'MY_PASSWORD_ENV',
			}));
			assert.equal(captured.addCredentialsCalls.length, 1, 'one addCredentials call');
			assert.deepEqual(captured.addCredentialsCalls[0].creds, {
				userEnv: 'MY_USER_ENV',
				passwordEnv: 'MY_PASSWORD_ENV',
			});
			assert.strictEqual(node.credentials, captured.addCredentialsCalls[0].creds, 'node.credentials is the saved object');
			assert.equal(node.pgPool.options.user, 'madame');
			assert.equal(node.pgPool.options.password, 'secret');
			assert.ok(captured.warnings.some((w) => /credential store/.test(w)), 'a warning mentions the credential store');
		} finally {
			restore();
		}
	});

	await itAsync('0.16.x userEnv/passwordEnv keys are copied into credentials', async function () {
		const restore = setEnv({ MY_USER_ENV: 'user16' });
		try {
			const { node, captured } = createConfigNode(Object.assign({}, BASE_CONFIG, {
				userFieldType: 'env',
				userEnv: 'MY_USER_ENV',
				passwordFieldType: 'env',
				passwordEnv: 'MY_PASSWORD_ENV',
			}));
			assert.equal(captured.addCredentialsCalls.length, 1);
			assert.deepEqual(captured.addCredentialsCalls[0].creds, {
				userEnv: 'MY_USER_ENV',
				passwordEnv: 'MY_PASSWORD_ENV',
			});
			assert.equal(node.pgPool.options.user, 'user16');
			assert.equal(node.pgPool.options.password, undefined, 'unset env resolves to undefined');
		} finally {
			restore();
		}
	});

	await itAsync('Existing credentials win and are not rewritten', async function () {
		const restore = setEnv({ OTHER_USER_ENV: 'fromcreds', MY_USER_ENV: 'fromenv', MY_PASSWORD_ENV: 'secret' });
		try {
			const { node, captured } = createConfigNode(Object.assign({}, BASE_CONFIG, {
				userFieldType: 'env',
				userEnv: 'MY_USER_ENV',
				passwordFieldType: 'env',
				passwordEnv: 'MY_PASSWORD_ENV',
			}), { credentials: { userEnv: 'OTHER_USER_ENV', passwordEnv: 'MY_PASSWORD_ENV' } });
			assert.equal(captured.addCredentialsCalls.length, 0, 'no rewrite when credentials are already stored');
			assert.equal(node.pgPool.options.user, 'fromcreds', 'credentials name has priority over the flow value');
			assert.equal(node.pgPool.options.password, 'secret');
			assert.ok(captured.warnings.length === 0, 'no migration warning');
		} finally {
			restore();
		}
	});

	await itAsync('Legacy plain text user/password are copied into credentials', async function () {
		const { node, captured } = createConfigNode(Object.assign({}, BASE_CONFIG, {
			userFieldType: 'str',
			user: 'admin',
			passwordFieldType: 'str',
			password: 'letmein',
		}), { credentials: { user: 'existing' } });
		assert.equal(captured.addCredentialsCalls.length, 1, 'one addCredentials call');
		assert.deepEqual(captured.addCredentialsCalls[0].creds, {
			user: 'existing',
			password: 'letmein',
		}, 'stored user is preserved, legacy password is added');
		assert.equal(node.pgPool.options.user, 'existing');
		assert.equal(node.pgPool.options.password, 'letmein');
		assert.ok(captured.warnings.some((w) => /credential store/.test(w)));
	});

	await itAsync('Credentials user takes priority over leftover flow values', async function () {
		const { node, captured } = createConfigNode(Object.assign({}, BASE_CONFIG, {
			userFieldType: 'cred',
			passwordFieldType: 'cred',
		}), { credentials: { user: 'creduser', password: 'credsecret' } });
		assert.equal(captured.addCredentialsCalls.length, 0);
		assert.equal(node.pgPool.options.user, 'creduser');
		assert.equal(node.pgPool.options.password, 'credsecret');
	});

	await itAsync('Global source resolves through the name kept in credentials', async function () {
		const { node, captured } = createConfigNode(Object.assign({}, BASE_CONFIG, {
			userFieldType: 'global',
			user: 'GKEY',
			passwordFieldType: 'cred',
		}), { global: { GKEY: 'globaluser' } });
		assert.deepEqual(captured.addCredentialsCalls[0].creds, { userEnv: 'GKEY' });
		assert.equal(node.pgPool.options.user, 'globaluser');
	});

	await itAsync('Idempotency: a second load does not grow the credentials object', async function () {
		const first = createConfigNode(Object.assign({}, BASE_CONFIG, {
			userFieldType: 'env',
			user: 'MY_USER_ENV',
			passwordFieldType: 'env',
			password: 'MY_PASSWORD_ENV',
		}));
		const stored = first.captured.addCredentialsCalls[0].creds;
		const second = createConfigNode(Object.assign({}, BASE_CONFIG, {
			userFieldType: 'env',
			user: 'MY_USER_ENV',
			passwordFieldType: 'env',
			password: 'MY_PASSWORD_ENV',
		}), { credentials: stored });
		assert.equal(second.captured.addCredentialsCalls.length, 0, 'no rewrite on the second load');
	});

	await itAsync('Missing RED.nodes.addCredentials keeps resolution through flow values', async function () {
		const restore = setEnv({ MY_USER_ENV: 'fallback' });
		try {
			const { node } = createConfigNode(Object.assign({}, BASE_CONFIG, {
				userFieldType: 'env',
				user: 'MY_USER_ENV',
				passwordFieldType: 'env',
				password: 'MY_PASSWORD_ENV',
			}), { noAddCredentials: true });
			assert.equal(node.pgPool.options.user, 'fallback');
		} finally {
			restore();
		}
	});
}

runAsyncTests().then(() => {
	console.log(`\n${'='.repeat(50)}`);
	console.log(`Tests completed: ${passed + failed} total`);
	console.log(`Passed: ${passed}`);
	console.log(`Failed: ${failed}`);
	console.log('='.repeat(50));

	process.exit(failed > 0 ? 1 : 0);
});
