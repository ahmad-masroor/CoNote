import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';

const name = 'conote_editor';
const port = 27018;
const [mongod = 'mongod', location = join(tmpdir(), 'conote-editor-mongo')] = process.argv.slice(2);
const dbPath = resolve(location);
const client = () => new mongoose.mongo.MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, {
  serverSelectionTimeoutMS: 750, connectTimeoutMS: 750
});

async function hello() {
  const admin = client();
  try { return await admin.db('admin').command({ hello: 1 }); }
  catch (error) {
    if (error.name !== 'MongoServerSelectionError') throw error;
    return null;
  } finally {
    await admin.close();
  }
}

async function waitFor(check, child) {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    if (child && child.exitCode !== null) throw new Error(`mongod exited; see ${join(dbPath, 'mongod.log')}`);
    const result = await hello();
    if (result && check(result)) return result;
    await delay(400);
  }
  throw new Error(`Timed out waiting for ${name} on port ${port}`);
}

let child;
try {
  const existing = await hello();
  if (existing && existing.setName !== name) throw new Error(`MongoDB on port ${port} is not ${name}; leaving it untouched`);
  if (!existing) {
    mkdirSync(dbPath, { recursive: true });
    child = spawn(mongod, ['--replSet', name, '--bind_ip', '127.0.0.1', '--port', String(port),
      '--dbpath', dbPath, '--logpath', join(dbPath, 'mongod.log'), '--logappend'], { detached: true, stdio: 'ignore', windowsHide: true });
    await new Promise((ok, fail) => { child.once('spawn', ok); child.once('error', fail); });
    const replica = await waitFor(result => result.isreplicaset || result.setName === name, child);
    if (!replica.setName) {
      const admin = client();
      try { await admin.db('admin').command({ replSetInitiate: { _id: name, members: [{ _id: 0, host: `localhost:${port}` }] } }); }
      finally { await admin.close(); }
    }
  }
  await waitFor(result => result.setName === name && result.isWritablePrimary, child);
  child?.unref();
  console.log(`${name} is ready on port ${port}${child ? ` (PID ${child.pid})` : ''}.`);
  console.log(`MONGO_URI=mongodb://127.0.0.1:${port}/conote_editor_dev?replicaSet=${name}`);
  console.log(`MONGO_TEST_URI=mongodb://127.0.0.1:${port}/conote_editor_test?replicaSet=${name}`);
} catch (error) {
  child?.kill();
  console.error(error.message);
  process.exitCode = 1;
}
