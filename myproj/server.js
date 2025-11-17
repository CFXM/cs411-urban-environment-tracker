const express = require('express');
const path = require('path');
const mysql = require('mysql2/promise');

const app = express();
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

const dbConfig = {
    host: '34.29.241.145',
    port: 3306,
    user: 'appuser',
    password: 'Abc12345!',
    database: 'Urban_Environment_Tracker',
    ssl: {rejectUnauthorized: false}
};

app.get('/', (req, res) => res.render('index', { title: 'CS411 Demo' }));

app.get('/health', async (req, res) => {
    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);
        
        const [rows] = await connection.query('SELECT 1 AS ok');
        res.json({ db: rows[0].ok === 1 ? 'up' : 'unknown' });
    } catch (e) {
        res.status(500).json({
            db: 'down',
            code: e.code,
            errno: e.errno,
            sqlState: e.sqlState,
            message: e.message
        });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.get('/api/q1', async (req, res) => {
    let connection;
    const sql = `
        SELECT c.city_id, c.name AS city_name, c.state_code, w.temp_c, s.avg_temp
        FROM Weather w
        JOIN CityData c ON w.weather_id = c.weather_id
        JOIN (
            SELECT c2.state_code, AVG(w2.temp_c) AS avg_temp
            FROM Weather w2 JOIN CityData c2 ON w2.weather_id = c2.weather_id
            GROUP BY c2.state_code
        ) s ON c.state_code = s.state_code
        WHERE w.temp_c > s.avg_temp
        ORDER BY c.state_code, w.temp_c DESC;
    `;
    try {
        connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.query(sql);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.get('/api/q2', async (req, res) => {
    let connection;
    const sql = `
        SELECT c.state_code, MAX(w.temp_c) AS state_temp
        FROM CityDataHistory ch 
        JOIN Weather w ON ch.weather_id = w.weather_id
        JOIN AirQuality a ON ch.air_quality_id = a.air_quality_id
        JOIN CityData c ON ch.city_id = c.city_id
        WHERE a.aqi > 50 AND w.humidity_pct > 60
        GROUP BY c.state_code
        ORDER BY state_temp DESC;
    `;
    try {
        connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.query(sql);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.get('/api/q3', async (req, res) => {
    let connection;
    const sql = `
        SELECT c.state_code
        FROM CityData c
        JOIN AirQuality a ON c.air_quality_id = a.air_quality_id
        JOIN Weather w ON c.weather_id = w.weather_id
        GROUP BY c.state_code
        HAVING AVG(w.humidity_pct) BETWEEN 40 AND 60
            AND AVG(a.aqi) <= 100;
    `;
    try {
        connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.query(sql);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

app.get('/api/q4', async (req, res) => {
    let connection;
    const sql = `
        SELECT c.city_id, c.name AS city_name, COUNT(fc.account_id) AS num_favorites
        FROM CityData c
        JOIN FavoriteCity fc ON c.city_id = fc.city_id
        JOIN AirQuality a ON c.air_quality_id = a.air_quality_id
        WHERE a.aqi < 100
        GROUP BY c.city_id, c.name
        HAVING COUNT(fc.account_id) > (
            SELECT AVG(fav_count) FROM (
                SELECT COUNT(account_id) AS fav_count
                FROM FavoriteCity
                GROUP BY city_id
            ) AS city_counts
        )
        ORDER BY num_favorites DESC;
    `;
    try {
        connection = await mysql.createConnection(dbConfig);
        const [rows] = await connection.query(sql);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    } finally {
        if (connection) {
            await connection.end();
        }
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));