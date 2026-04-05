import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 50,               // virtual users
  duration: '30s',       // test duration
};

export default function () {
  const url = 'http://localhost:3000/api/chunks/upload';

  const payload = JSON.stringify({
    recordingId: 'test-recording',
    chunkId: `${__VU}-${__ITER}`,
    sequenceNumber: __ITER,
    durationMs: 5000,
    audio: 'fake-audio-data'
  });

  const params = {
    headers: {
      'Content-Type': 'application/json',
    },
  };

  const res = http.post(url, payload, params);

  check(res, {
    'status is 200': (r) => r.status === 200,
  });

  sleep(0.1);
}