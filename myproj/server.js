const express = require('express');
const path = require('path');
const mysql = require('mysql2/promise');
const session = require('express-session');
const { spawn } = require('child_process');
require('dotenv').config();

let taskStatus = {
    running: false,
    current: 0,
    total: 1000,
    message: 'Idle',
    done: false,
    error: null,
};

const app = express();
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false}));

const dbConfig = {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    ssl: {rejectUnauthorized: false}
};

function requireAdmin(req, res, next) {
    if (req.session && req.session.isAdmin) return next();
    res.redirect('/admin/login');
}

app.get('/', (req, res) => res.render('index', { title: 'CS411 Demo' }));

app.get('/admin', requireAdmin, (req, res) => res.render('admin', { title: 'Admin Panel' }));

app.get('/admin/login', (req, res) => res.render('admin_login', { title: 'Admin Login', error: null }));

app.post('/admin/login', (req, res) => {
    const { username, password } = req.body;
    const ADMIN_USER = process.env.ADMIN_USER;
    const ADMIN_PASS = process.env.ADMIN_PASS;

    if (username === ADMIN_USER && password === ADMIN_PASS) {
        req.session.isAdmin = true;
        return res.redirect('/admin');
    }

    return res.status(401).render('admin_login', {
        title: 'Admin Login',
        error: 'Invalid username or password'
    });
});

app.post('/admin/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/admin/login');
    });
});

app.post('/admin/refresh-data', requireAdmin, (req, res) => {
    if (taskStatus.running) {
        return res.status(400).send('A task is already running.');
    }

    const scriptPath = path.join(__dirname, 'scripts', 'update_data.py');
    const pythonPath = path.join(__dirname, 'venv/bin/python3');

    taskStatus = {
        running: true,
        current: 0,
        total: 1000,
        message: 'Starting...',
        done: false,
        error: null,
    };

    const python = spawn(pythonPath, [scriptPath], {
        env: { ...process.env },
        cwd: __dirname,
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    python.stdout.on('data', (data) => {
        const text = data.toString();
        console.log('PY:', text.trim());

        const totalMatch = text.match(/Found\s+(\d+)\s+cities to update/i);
        if (totalMatch) {
            taskStatus.total = parseInt(totalMatch[1], 10);
        }

        const updates = text.match(/=== Updating city:/g);
        if (updates && updates.length > 0) {
            taskStatus.current += updates.length;
            taskStatus.message = `Updated ${taskStatus.current}/${taskStatus.total} cities`;
        }

        if (text.includes('All cities updated successfully')) {
            taskStatus.message = 'All cities updated successfully.';
        }
    });

    python.stderr.on('data', (data) => {
        const msg = data.toString();
        console.error('PY ERR:', msg);
        taskStatus.message = 'Error running update script (see server log).';
    });

    python.on('close', (code) => {
        taskStatus.running = false;
        taskStatus.done = true;

        if (code === 0) {
            taskStatus.message = 'Completed successfully!';
        } else {
            taskStatus.error = `Exited with code ${code}`;
            taskStatus.message = taskStatus.error;
        }

        console.log('Python task finished with code', code);
    });

    res.send('Started background task.');
});

app.get('/admin/progress', requireAdmin, (req, res) => {
    res.json(taskStatus);
});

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

const PORT = process.env.PORT;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));