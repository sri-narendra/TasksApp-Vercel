import { MongoClient, ObjectId } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = 'tasksdb';
const COLLECTION = 'boards';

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
  // Supabase used 'id'. So we map MongoDB's _id to id.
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
    return jsonResponse(res, 500, { error: 'Database connection failed', details: err.message, stack: err.stack, uri_exists: !!MONGODB_URI });
  }

  const collection = db.collection(COLLECTION);
  const { id } = req.query; // dynamic route from vercel.json: /api/boards/:id

  // ─── GET /api/boards ────────────────────────────────────────────────────────
  if (req.method === 'GET' && !id) {
    try {
      const boards = await collection.find({}).sort({ created_at: 1 }).toArray();
      return jsonResponse(res, 200, boards.map(mapDoc));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── POST /api/boards ───────────────────────────────────────────────────────
  if (req.method === 'POST') {
    try {
      const { title } = req.body || {};
      if (!title) return jsonResponse(res, 400, { error: 'Title required' });

      const doc = {
        title,
        created_at: new Date().toISOString()
      };
      
      const result = await collection.insertOne(doc);
      return jsonResponse(res, 201, mapDoc({ ...doc, _id: result.insertedId }));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── PATCH /api/boards/:id ──────────────────────────────────────────────────
  if (req.method === 'PATCH' && id) {
    try {
      const { title, background } = req.body || {};
      const updates = {};
      if (title !== undefined) updates.title = title;
      if (background !== undefined) updates.background = background;

      if (Object.keys(updates).length === 0) {
        return jsonResponse(res, 400, { error: 'Nothing to update' });
      }

      const result = await collection.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: updates },
        { returnDocument: 'after' }
      );

      if (!result) return jsonResponse(res, 404, { error: 'Board not found' });
      return jsonResponse(res, 200, mapDoc(result));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── DELETE /api/boards/:id ─────────────────────────────────────────────────
  if (req.method === 'DELETE' && id) {
    try {
      await collection.deleteOne({ _id: new ObjectId(id) });
      // Also delete related lists and tasks (Optional but good for cleanup)
      await db.collection('lists').deleteMany({ board_id: id });
      return jsonResponse(res, 200, { success: true });
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  return jsonResponse(res, 405, { error: 'Method not allowed' });
}
