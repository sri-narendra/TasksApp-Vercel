import { MongoClient, ObjectId } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = 'tasksdb';
const COLLECTION = 'lists';

let cachedClient = null;

async function getDb() {
  if (cachedClient && cachedClient.topology && cachedClient.topology.isConnected()) {
    return cachedClient.db(DB_NAME);
  }
  const client = new MongoClient(MONGODB_URI, { maxPoolSize: 1 });
  await client.connect();
  cachedClient = client;
  return client.db(DB_NAME);
}

function jsonResponse(res, status, data) {
  res.setHeader('Content-Type', 'application/json');
  return res.status(status).json(data);
}

function mapDoc(doc) {
  if (!doc) return null;
  const mapped = { ...doc, id: doc._id.toString() };
  delete mapped._id;
  return mapped;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  let db;
  try {
    db = await getDb();
  } catch (err) {
    return jsonResponse(res, 500, { error: 'Database connection failed' });
  }

  const collection = db.collection(COLLECTION);
  const { id, reorder, boardId } = req.query; 

  // ─── GET /api/lists ─────────────────────────────────────────────────────────
  if (req.method === 'GET') {
    try {
      // Vercel routes query params. So ?boardId=123 is in req.query.boardId
      const query = boardId ? { board_id: boardId } : {};
      const lists = await collection.find(query)
        .sort({ position: 1, created_at: 1 })
        .toArray();
      return jsonResponse(res, 200, lists.map(mapDoc));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── POST /api/lists ────────────────────────────────────────────────────────
  if (req.method === 'POST') {
    try {
      const { title, boardId: bId } = req.body || {};
      if (!title) return jsonResponse(res, 400, { error: 'Title required' });

      const doc = {
        title,
        board_id: bId || null,
        created_at: new Date().toISOString()
      };
      
      const result = await collection.insertOne(doc);
      return jsonResponse(res, 201, mapDoc({ ...doc, _id: result.insertedId }));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── PATCH /api/lists/reorder ───────────────────────────────────────────────
  if (req.method === 'PATCH' && reorder === 'true') {
    try {
      const { orderedIds } = req.body || {};
      if (!orderedIds || !Array.isArray(orderedIds)) {
        return jsonResponse(res, 400, { error: 'orderedIds required' });
      }

      // MongoDB bulk operation for performance
      const bulkOps = orderedIds.map((listId, index) => ({
        updateOne: {
          filter: { _id: new ObjectId(listId) },
          update: { $set: { position: index } }
        }
      }));

      if (bulkOps.length > 0) {
        await collection.bulkWrite(bulkOps);
      }
      return jsonResponse(res, 200, { success: true });
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── PATCH /api/lists/:id ───────────────────────────────────────────────────
  if (req.method === 'PATCH' && id) {
    try {
      const { title, boardId: bId, color, task_color } = req.body || {};
      const updates = {};
      
      if (title !== undefined) updates.title = title;
      if (bId !== undefined) updates.board_id = bId;
      if (color !== undefined) updates.color = color;
      if (task_color !== undefined) updates.task_color = task_color;

      if (Object.keys(updates).length === 0) {
        return jsonResponse(res, 400, { error: 'Nothing to update' });
      }

      const result = await collection.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: updates },
        { returnDocument: 'after' }
      );

      if (!result) return jsonResponse(res, 404, { error: 'List not found' });
      return jsonResponse(res, 200, mapDoc(result));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── DELETE /api/lists/:id ──────────────────────────────────────────────────
  if (req.method === 'DELETE' && id) {
    try {
      await collection.deleteOne({ _id: new ObjectId(id) });
      // Cleanup tasks for this list
      await db.collection('tasks').deleteMany({ list_id: id });
      return jsonResponse(res, 200, { success: true });
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  return jsonResponse(res, 405, { error: 'Method not allowed' });
}
