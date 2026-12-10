require('dotenv').config();
const { Sequelize } = require('sequelize');

const useSsl = String(process.env.DB_SSL || '').trim().toLowerCase() === 'true';
const sslRejectUnauthorized =
  String(process.env.DB_SSL_REJECT_UNAUTHORIZED || 'true').trim().toLowerCase() !== 'false';

function parsePoolInt(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASS,
  {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    dialect: 'mysql',
    logging: false,
    pool: {
      max: parsePoolInt(process.env.DB_POOL_MAX, 10),
      min: parsePoolInt(process.env.DB_POOL_MIN, 0),
      acquire: parsePoolInt(process.env.DB_POOL_ACQUIRE, 30000),
      idle: parsePoolInt(process.env.DB_POOL_IDLE, 10000),
    },
    ...(useSsl
      ? {
          dialectOptions: {
            ssl: {
              rejectUnauthorized: sslRejectUnauthorized,
            },
          },
        }
      : {}),
  }
);

module.exports = sequelize;
