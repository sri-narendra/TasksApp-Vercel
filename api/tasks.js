import { MongoClient, ObjectId } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = 'tasksdb';
const COLLECTION = 'tasks';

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
  const { id, listId, bulk, reorder, action } = req.query; 

  // ─── GET /api/tasks ─────────────────────────────────────────────────────────
  if (req.method === 'GET') {
    try {
      const tasks = await collection.find({})
        .sort({ position: 1, created_at: -1 })
        .toArray();
      return jsonResponse(res, 200, tasks.map(mapDoc));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── POST /api/tasks/bulk ───────────────────────────────────────────────────
  if (req.method === 'POST' && bulk === 'true') {
    try {
      const { tasks } = req.body || {};
      if (!tasks || !Array.isArray(tasks)) {
        return jsonResponse(res, 400, { error: 'Tasks array required' });
      }

      const rows = tasks.map(t => ({
        title: t.title,
        list_id: t.listId,
        description: t.description || null,
        due_date: t.due_date || null,
        completed: !!t.completed,
        is_starred: !!t.is_starred,
        position: t.position || 0,
        recurrence: t.recurrence || null,
        completed_at: t.completed ? new Date().toISOString() : null,
        created_at: new Date().toISOString()
      }));

      if (rows.length === 0) return jsonResponse(res, 201, []);
      
      const result = await collection.insertMany(rows);
      
      // MongoDB insertMany returns an object mapping indexes to _ids
      const returnDocs = rows.map((r, i) => mapDoc({ ...r, _id: result.insertedIds[i] }));
      return jsonResponse(res, 201, returnDocs);
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── POST /api/tasks ────────────────────────────────────────────────────────
  if (req.method === 'POST' && !bulk) {
    try {
      const { title, listId, description, due_date, completed, is_starred, position, recurrence } = req.body || {};
      if (!title || !listId) return jsonResponse(res, 400, { error: 'Title/ListId required' });

      const doc = {
        title,
        list_id: listId,
        description: description || null,
        due_date: due_date || null,
        completed: !!completed,
        is_starred: !!is_starred,
        position: position || 0,
        recurrence: recurrence || null,
        completed_at: completed ? new Date().toISOString() : null,
        created_at: new Date().toISOString()
      };

      const result = await collection.insertOne(doc);
      return jsonResponse(res, 201, mapDoc({ ...doc, _id: result.insertedId }));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── PATCH /api/tasks/reorder ───────────────────────────────────────────────
  if (req.method === 'PATCH' && reorder === 'true') {
    try {
      const { orderedIds } = req.body || {};
      if (!orderedIds || !Array.isArray(orderedIds)) {
        return jsonResponse(res, 400, { error: 'Ids required' });
      }

      const bulkOps = orderedIds.map((taskId, index) => ({
        updateOne: {
          filter: { _id: new ObjectId(taskId) },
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

  // ─── PATCH /api/tasks/:id ───────────────────────────────────────────────────
  if (req.method === 'PATCH' && id) {
    try {
      const updates = { ...req.body };
      
      if (updates.completed === true) {
        updates.completed_at = new Date().toISOString();
      } else if (updates.completed === false) {
        updates.completed_at = null;
      }

      // Cleanup undefined updates
      for (let key in updates) {
        if (updates[key] === undefined) delete updates[key];
      }

      if (Object.keys(updates).length === 0) {
        return jsonResponse(res, 400, { error: 'Nothing to update' });
      }

      const result = await collection.findOneAndUpdate(
        { _id: new ObjectId(id) },
        { $set: updates },
        { returnDocument: 'after' }
      );

      if (!result) return jsonResponse(res, 404, { error: 'Task not found' });
      return jsonResponse(res, 200, mapDoc(result));
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── DELETE /api/tasks/completed/:listId ────────────────────────────────────
  if (req.method === 'DELETE' && action === 'completed' && listId) {
    try {
      await collection.deleteMany({ list_id: listId, completed: true });
      return jsonResponse(res, 200, { success: true });
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  // ─── DELETE /api/tasks/:id ──────────────────────────────────────────────────
  if (req.method === 'DELETE' && id) {
    try {
      await collection.deleteOne({ _id: new ObjectId(id) });
      return jsonResponse(res, 200, { success: true });
    } catch (err) {
      return jsonResponse(res, 500, { error: err.message });
    }
  }

  return jsonResponse(res, 405, { error: 'Method not allowed' });
}
