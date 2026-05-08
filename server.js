const path = require("path");
const express = require("express");
const mysql = require("mysql2/promise");

const app = express();
const port = Number(process.env.PORT || 80);

let pool;

app.use(express.json());
app.use(express.static(__dirname));

app.get("/api/health", async (_req, res) => {
  try {
    await ensureDatabase();
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message });
  }
});

app.get("/api/inventory", async (_req, res) => {
  try {
    await ensureDatabase();
    const [products] = await pool.query(
      `SELECT
        id,
        name,
        category,
        condition_text AS conditionText,
        stock,
        min_stock AS minStock,
        note,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM products
      WHERE stock > 0
      ORDER BY updated_at DESC`,
    );
    const [history] = await pool.query(
      `SELECT
        id,
        type,
        name,
        category,
        condition_text AS conditionText,
        quantity,
        note,
        created_at AS createdAt
      FROM stock_history
      ORDER BY created_at DESC
      LIMIT 60`,
    );
    res.json({ ok: true, products, history });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message });
  }
});

app.post("/api/stock", async (req, res) => {
  const payload = normalizeStockPayload(req.body);
  if (!payload) {
    res.status(400).json({ ok: false, message: "参数不完整" });
    return;
  }

  let connection;
  try {
    connection = await getConnection();
    await connection.beginTransaction();

    const [rows] = await connection.query("SELECT * FROM products WHERE id = ? FOR UPDATE", [payload.productId]);
    const existing = rows[0];

    if (payload.type === "out") {
      if (!existing) {
        throw new UserError("请先选择要出库的商品");
      }
      if (existing.stock < payload.quantity) {
        throw new UserError("库存不足，无法出库");
      }
    }

    if (existing) {
      const nextStock = payload.type === "in" ? existing.stock + payload.quantity : existing.stock - payload.quantity;
      await connection.query(
        `UPDATE products
         SET stock = ?, min_stock = ?, note = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [nextStock, payload.minStock, payload.note || existing.note || "", payload.productId],
      );
    } else {
      await connection.query(
        `INSERT INTO products
          (id, name, category, condition_text, stock, min_stock, note)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          payload.productId,
          payload.name,
          payload.category,
          payload.condition,
          payload.quantity,
          payload.minStock,
          payload.note,
        ],
      );
    }

    await connection.query(
      `INSERT INTO stock_history
        (type, product_id, name, category, condition_text, quantity, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        payload.type,
        payload.productId,
        payload.name,
        payload.category,
        payload.condition,
        payload.quantity,
        payload.note,
      ],
    );

    await connection.commit();
    res.json({ ok: true });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }
    const status = error instanceof UserError ? 400 : 500;
    res.status(status).json({ ok: false, message: error.message });
  } finally {
    if (connection) {
      connection.release();
    }
  }
});

app.post("/api/clear", async (_req, res) => {
  try {
    await ensureDatabase();
    await pool.query("DELETE FROM stock_history");
    await pool.query("DELETE FROM products");
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(port, () => {
  console.log(`Inventory app listening on ${port}`);
});

async function getConnection() {
  await ensureDatabase();
  return pool.getConnection();
}

async function ensureDatabase() {
  if (!pool) {
    const databaseConfig = getDatabaseConfig();
    await createDatabaseIfMissing(databaseConfig);
    pool = mysql.createPool({
      host: databaseConfig.host,
      port: databaseConfig.port,
      user: databaseConfig.user,
      password: databaseConfig.password,
      database: databaseConfig.database,
      waitForConnections: true,
      connectionLimit: 10,
      charset: "utf8mb4",
      timezone: "+08:00",
    });
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id VARCHAR(255) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(80) NOT NULL,
      condition_text VARCHAR(80) NOT NULL,
      stock INT NOT NULL DEFAULT 0,
      min_stock INT NOT NULL DEFAULT 0,
      note TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_products_name (name),
      INDEX idx_products_updated_at (updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_history (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      type ENUM('in', 'out') NOT NULL,
      product_id VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(80) NOT NULL,
      condition_text VARCHAR(80) NOT NULL,
      quantity INT NOT NULL,
      note TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_history_created_at (created_at),
      INDEX idx_history_product_id (product_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

async function createDatabaseIfMissing(databaseConfig) {
  const database = databaseConfig.database;
  if (!/^[A-Za-z0-9_$]+$/.test(database)) {
    throw new Error("数据库名只能包含字母、数字、下划线和 $");
  }

  const connection = await mysql.createConnection({
    host: databaseConfig.host,
    port: databaseConfig.port,
    user: databaseConfig.user,
    password: databaseConfig.password,
    charset: "utf8mb4",
    timezone: "+08:00",
  });

  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${database}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await connection.end();
  }
}

function normalizeStockPayload(body) {
  const type = body.type === "out" ? "out" : "in";
  const name = String(body.name || "").trim();
  const category = String(body.category || "").trim();
  const condition = String(body.condition || "").trim();
  const quantity = Number(body.quantity);
  const minStock = Math.max(0, Number(body.minStock || 0));
  const note = String(body.note || "").trim();
  const productId = String(body.productId || makeProductId(name, category, condition));

  if (!name || !category || !condition || !Number.isInteger(quantity) || quantity <= 0) {
    return null;
  }

  return { type, productId, name, category, condition, quantity, minStock, note };
}

function makeProductId(name, category, condition) {
  return `${name.trim().toLowerCase()}|${category}|${condition}`;
}

function firstEnv(...names) {
  for (const name of names) {
    if (process.env[name]) return process.env[name];
  }
  return "";
}

function getDatabaseConfig() {
  const rawHost = firstEnv("MYSQL_HOST", "MYSQL_ADDRESS", "MYSQL_SERVER", "DB_HOST");
  const parsed = parseHostPort(rawHost);
  return {
    host: parsed.host,
    port: Number(firstEnv("MYSQL_PORT", "DB_PORT") || parsed.port || 3306),
    user: firstEnv("MYSQL_USERNAME", "MYSQL_USER", "DB_USER") || "root",
    password: firstEnv("MYSQL_PASSWORD", "MYSQL_PASS", "DB_PASSWORD"),
    database: firstEnv("MYSQL_DATABASE", "MYSQL_DB", "DB_DATABASE") || "inventory",
  };
}

function parseHostPort(value) {
  const hostValue = String(value || "").trim();
  if (!hostValue) {
    return { host: "127.0.0.1", port: 3306 };
  }

  const match = hostValue.match(/^(.+):(\d+)$/);
  if (!match) {
    return { host: hostValue, port: 3306 };
  }

  return {
    host: match[1],
    port: Number(match[2]),
  };
}

class UserError extends Error {}
