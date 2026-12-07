/*
 * ライブラリ（出品データの置き場）の操作。画面から呼ぶのはここだけにして、通信の細かいことを隠す。
 */
(function (root) {
  'use strict';

  const I = root.FrimaItem || (typeof require === 'function' ? require('./item.js') : null);
  const BUCKET = 'item-images';

  function createLibrary(supa) {
    const { db, files } = supa;

    async function myLibraries() {
      return (await db.rpc('my_libraries')) || [];
    }

    async function listItems(libraryId) {
      const rows = await db.select('items', {
        select: '*',
        library_id: `eq.${libraryId}`,
        archived: 'eq.false',
        order: 'updated_at.desc',
        limit: 500,
      });
      return (rows || []).map(I.fromRow);
    }

    /**
     * 出品データを保存する。
     * images：並び順どおりの [{ path }（保存済みの写真）| { blob }（新しい写真）]
     * 返り値：保存後の出品データ
     */
    async function saveItem(libraryId, item, images, onProgress) {
      const session = await supa.getSession();
      const row = I.toRow(item);
      let saved;
      if (item.id) {
        [saved] = await db.update('items', { id: `eq.${item.id}` }, row);
      } else {
        [saved] = await db.insert('items', [Object.assign({}, row, { library_id: libraryId, created_by: session.userId, image_paths: [] })]);
      }
      if (!saved) throw new Error('保存できませんでした（権限がない可能性があります）');
      const before = saved.image_paths || [];
      const paths = [];
      const stamp = Date.now().toString(36);
      const list = (images || []).slice(0, 20);
      for (let i = 0; i < list.length; i++) {
        const im = list[i];
        if (im.path) paths.push(im.path);
        else if (im.blob) {
          if (onProgress) onProgress(i + 1, list.length);
          const path = `${libraryId}/${saved.id}/${stamp}_${String(i + 1).padStart(2, '0')}.jpg`;
          await files.upload(BUCKET, path, im.blob);
          paths.push(path);
        }
      }
      const changed = paths.length !== before.length || paths.some((p, i) => p !== before[i]);
      if (changed) [saved] = await db.update('items', { id: `eq.${saved.id}` }, { image_paths: paths });
      const gone = before.filter((p) => !paths.includes(p));
      if (gone.length) await files.remove(BUCKET, gone).catch(() => {});
      return I.fromRow(saved);
    }

    async function deleteItem(item) {
      await db.remove('items', { id: `eq.${item.id}` });
      if (item.imagePaths && item.imagePaths.length) await files.remove(BUCKET, item.imagePaths).catch(() => {});
    }

    const thumbs = (paths) => files.signedUrls(BUCKET, paths, 3600);
    const downloadImage = (path) => files.download(BUCKET, path);

    // ---- 友達 ----
    const createInvite = (maxUses) => db.rpc('create_invite', { max_uses: maxUses || 1 });
    const joinLibrary = (code) => db.rpc('join_library', { invite_code: String(code || '').trim() });

    async function members(libraryId) {
      const rows = await db.select('library_members', { select: 'user_id,role,created_at', library_id: `eq.${libraryId}`, order: 'created_at' });
      const ids = (rows || []).map((r) => r.user_id);
      const profiles = ids.length ? await db.select('profiles', { select: 'id,email,display_name', id: `in.(${ids.join(',')})` }) : [];
      const byId = Object.fromEntries((profiles || []).map((p) => [p.id, p]));
      return (rows || []).map((r) => ({
        userId: r.user_id,
        role: r.role,
        joinedAt: r.created_at,
        email: (byId[r.user_id] && byId[r.user_id].email) || '',
        name: (byId[r.user_id] && byId[r.user_id].display_name) || '',
      }));
    }

    const removeMember = (libraryId, userId) =>
      db.remove('library_members', { library_id: `eq.${libraryId}`, user_id: `eq.${userId}`, role: 'eq.friend' });

    async function invites(libraryId) {
      return (
        (await db.select('invites', {
          select: 'id,code,expires_at,max_uses,uses,revoked',
          library_id: `eq.${libraryId}`,
          revoked: 'eq.false',
          expires_at: `gt.${new Date().toISOString()}`,
          order: 'created_at.desc',
        })) || []
      ).filter((x) => x.uses < x.max_uses);
    }
    const revokeInvite = (id) => db.update('invites', { id: `eq.${id}` }, { revoked: true });

    // ---- コピー出品の履歴 ----
    async function recordCopy(item) {
      const session = await supa.getSession();
      await db.insert('copy_events', [
        { library_id: item.libraryId, item_id: item.id, item_title: item.title.slice(0, 200), user_id: session.userId, platform: item.platform || 'mercari' },
      ]);
    }

    async function copyHistory(libraryId) {
      const rows = await db.select('copy_events', {
        select: 'id,item_id,item_title,user_id,platform,created_at',
        library_id: `eq.${libraryId}`,
        order: 'created_at.desc',
        limit: 200,
      });
      return rows || [];
    }

    // ---- 定型文 ----
    const templates = () => db.select('templates', { select: 'id,name,body', order: 'created_at' });
    async function addTemplate(name, body) {
      const session = await supa.getSession();
      return db.insert('templates', [{ user_id: session.userId, name: String(name).slice(0, 40), body: String(body).slice(0, 2000) }]);
    }
    const deleteTemplate = (id) => db.remove('templates', { id: `eq.${id}` });

    return {
      myLibraries,
      listItems,
      saveItem,
      deleteItem,
      thumbs,
      downloadImage,
      createInvite,
      joinLibrary,
      members,
      removeMember,
      invites,
      revokeInvite,
      recordCopy,
      copyHistory,
      templates,
      addTemplate,
      deleteTemplate,
    };
  }

  const api = { createLibrary, BUCKET };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FrimaLibrary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
