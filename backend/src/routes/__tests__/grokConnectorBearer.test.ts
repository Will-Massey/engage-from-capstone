import express from 'express';
import request from 'supertest';
import assistantConfirm from '../proposals/assistantConfirm';
import grokStaff from '../grokConnectorStaff';

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/integrations/grok', grokStaff);
  a.use('/api/proposals', assistantConfirm);
  return a;
}

describe('connector bearer is not a staff session', () => {
  it('rejects eng_grok_ on mint and on confirm, and does not echo the token', async () => {
    const token = `eng_grok_${'ab'.repeat(32)}`;
    const minted = await request(app())
      .post('/api/integrations/grok/token')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(minted.status).toBe(401);
    expect(JSON.stringify(minted.body)).not.toContain(token);

    const confirmed = await request(app())
      .post('/api/proposals/p1/confirm-for-assistant')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(confirmed.status).toBe(401);
    expect(JSON.stringify(confirmed.body)).not.toContain(token);
  });
});
