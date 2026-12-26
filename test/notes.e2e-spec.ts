import { NestExpressApplication } from '@nestjs/platform-express';
import * as request from 'supertest';
import { ada, createApp } from './app';

describe('notes', () => {
  let app: NestExpressApplication;
  let api: ReturnType<typeof request>;
  let mine: [string, string];
  let theirs: [string, string];

  beforeAll(async () => {
    ({ app, api } = await createApp());
    const signUp = async (email: string): Promise<[string, string]> => {
      const { body } = await api.post('/auth/signup').send({ ...ada, email });
      return ['Authorization', `Bearer ${body.access_token}`];
    };
    mine = await signUp('ada@example.com');
    theirs = await signUp('bob@example.com');
  });
  afterAll(() => app.close());

  it('creates, changes one field and deletes', async () => {
    const { body: note } = await api
      .post('/notes')
      .set(...mine)
      .send({ title: 'Ideas', content: '' })
      .expect(201);
    const { body: changed } = await api
      .patch(`/notes/${note.id}`)
      .set(...mine)
      .send({ content: 'Looms' })
      .expect(200);
    expect(changed).toMatchObject({ title: 'Ideas', content: 'Looms' });
    await api
      .delete(`/notes/${note.id}`)
      .set(...mine)
      .expect(204);
    await api
      .get(`/notes/${note.id}`)
      .set(...mine)
      .expect(404);
  });

  it('hides notes from everybody else', async () => {
    const { body: note } = await api
      .post('/notes')
      .set(...mine)
      .send({ title: 'Private', content: 'x' });
    const url = `/notes/${note.id}`;
    await api
      .get(url)
      .set(...theirs)
      .expect(404);
    await api
      .patch(url)
      .set(...theirs)
      .send({ title: 'Taken' })
      .expect(404);
    await api
      .delete(url)
      .set(...theirs)
      .expect(404);
    const { body: list } = await api
      .get('/notes')
      .set(...theirs)
      .expect(200);
    expect(list).toEqual([]);
    await api.get('/notes').expect(401);
  });

  it('refuses bad input', async () => {
    await api
      .post('/notes')
      .set(...mine)
      .send({ title: '', content: 'x' })
      .expect(400);
    await api
      .get('/notes/not-an-id')
      .set(...mine)
      .expect(400);
  });
});
