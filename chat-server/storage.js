import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

// В клиент уходит только UUID вложения. Бакет и подписанные ссылки ему не нужны.
export async function photoStorage(directory) {
  const Bucket = process.env.CHAT_S3_BUCKET;
  if (!directory && Bucket) {
    const { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const endpoint = process.env.CHAT_S3_ENDPOINT;
    if (endpoint && !endpoint.startsWith('https://')) throw Error('Для CHAT_S3_ENDPOINT требуется HTTPS');
    const s3 = new S3Client({ endpoint, forcePathStyle: Boolean(endpoint) });
    const location = (key) => ({ Bucket, Key: 'chat/' + key });
    return {
      put: (key, Body) => s3.send(new PutObjectCommand({ ...location(key), Body, ContentType: 'image/jpeg' })),
      async get(key) {
        const { Body } = await s3.send(new GetObjectCommand(location(key)));
        return Buffer.from(await Body.transformToByteArray());
      },
      remove: (key) => s3.send(new DeleteObjectCommand(location(key)))
    };
  }
  const dir = directory || process.env.CHAT_STORAGE || path.resolve('data/chat-files');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return {
    put: (key, data) => writeFile(path.join(dir, key), data, { flag: 'wx', mode: 0o600 }),
    get: (key) => readFile(path.join(dir, key)),
    remove: (key) => unlink(path.join(dir, key))
  };
}
