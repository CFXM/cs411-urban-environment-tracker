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

function requireUser(req, res, next) {
    if (req.session && req.session.user) return next();

    if (req.path.startsWith('/api/')) {
        return res.status(401).json({ error: 'Not logged in' });
    }

    return res.redirect('/login');
}

app.get('/', (req, res) => res.render('index', {title: 'CS411 Demo', user: req.session.user || null}));

app.get('/cities', requireUser, async (req, res) => {
    const keyword = (req.query.q || '').trim();
    const accountId = req.session.user.account_id;
    let connection;

    try {
        connection = await mysql.createConnection(dbConfig);

        let sql;
        let params = [];

        if (keyword) {
            sql = `
                SELECT c.city_id, c.name, c.state_code, c.country_code, f.purpose AS favorite_purpose
                FROM CityData c
                LEFT JOIN FavoriteCity f
                  ON f.city_id = c.city_id
                  AND f.account_id = ?
                WHERE c.name        LIKE CONCAT('%', ?, '%')
                ORDER BY c.state_code, c.name
                LIMIT 200;
            `;
            params = [accountId, keyword];
        } else {
            sql = `
                SELECT c.city_id, c.name, c.state_code, c.country_code, f.purpose AS favorite_purpose
                FROM CityData c
                LEFT JOIN FavoriteCity f
                  ON f.city_id = c.city_id
                  AND f.account_id = ?
                ORDER BY c.state_code, c.name
                LIMIT 200;
            `;
            params = [accountId];
        }

        const [rows] = await connection.query(sql, params);

        res.render('cities', {
            title: 'Browse Cities',
            cities: rows,
            user: req.session.user,
            keyword: keyword
        });
    } catch (e) {
        console.error('Load cities error:', e);
        res.status(500).render('error', {
            message: 'Failed to load cities',
            error: e
        });
    } finally {
        if (connection) await connection.end();
    }
});

app.get('/cities/:city_id', requireUser, async (req, res) => {
    const cityId = Number(req.params.city_id);
    let connection;

    try {
        connection = await mysql.createConnection(dbConfig);

        const days = 7;

        const [rowsSP] = await connection.query(
            'CALL get_city_summary(?, ?)',
            [cityId, days]
        );

        if (!Array.isArray(rowsSP) || !rowsSP[0] || rowsSP[0].length === 0) {
            return res.status(404).render('error', {
                message: 'City not found',
                error: {}
            });
        }

        const city = rowsSP[0][0];
        const historyRows = rowsSP[1] || [];

        let summary = null;
        if (Array.isArray(rowsSP[2]) && rowsSP[2].length > 0) {
            summary = rowsSP[2][0];
        }

        res.render('city_detail', {
            title: `City Detail - ${city.name}`,
            city,
            history: historyRows,
            summary,
            user: req.session.user
        });
    } catch (e) {
        console.error('Load city detail error:', e);
        res.status(500).render('error', {
            message: 'Failed to load city detail',
            error: e
        });
    } finally {
        if (connection) await connection.end();
    }
});

app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/');
    res.render('login', { title: 'User Login', error: null });
});

app.post('/login', async (req, res) => {
    const { email, password } = req.body;

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        const [rows] = await connection.query(
            'SELECT * FROM Account WHERE email = ? AND password = ?',
            [email, password]
        );

        if (rows.length === 0) {
            return res.status(401).render('login', {
                title: 'User Login',
                error: 'Invalid email or password'
            });
        }

        const user = rows[0];
        req.session.user = {
            account_id: user.account_id,
            email: user.email
        };

        return res.redirect('/');
    } catch (e) {
        console.error('User login error:', e);
        return res.status(500).render('login', {
            title: 'User Login',
            error: 'Server error, please try again later'
        });
    } finally {
        if (connection) await connection.end();
    }
});

app.get('/register', (req, res) => {
    if (req.session.user) return res.redirect('/');
    res.render('register', { title: 'User Register', error: null });
});

app.post('/register', async (req, res) => {
    const { email, password, confirm_password } = req.body;

    if (!email || !password || !confirm_password) {
        return res.render('register', {
            title: 'User Register',
            error: 'All fields are required'
        });
    }

    if (password !== confirm_password) {
        return res.render('register', {
            title: 'User Register',
            error: 'Passwords do not match'
        });
    }

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        const [exists] = await connection.query(
            'SELECT account_id FROM Account WHERE email = ?',
            [email]
        );
        if (exists.length > 0) {
            return res.render('register', {
                title: 'User Register',
                error: 'Email already registered'
            });
        }

        const [rows] = await connection.query(
            'SELECT COALESCE(MAX(account_id), 0) AS max_id FROM Account;'
        );
        const next_account_id = rows[0].max_id + 1;

        await connection.query(
            'INSERT INTO Account (account_id, email, password) VALUES (?, ?, ?)',
            [next_account_id, email, password]
        );

        return res.redirect('/login');
    } catch (e) {
        console.error('User register error:', e);
        return res.status(500).render('register', {
            title: 'User Register',
            error: 'Server error, please try again later'
        });
    } finally {
        if (connection) await connection.end();
    }
});

app.get('/change-password', requireUser, (req, res) => {
    res.render('change_password', {
        title: 'Change Password',
        error: null,
        success: null
    });
});

app.post('/change-password', requireUser, async (req, res) => {
    const { old_password, new_password, confirm_password } = req.body;

    if (!old_password || !new_password || !confirm_password) {
        return res.render('change_password', {
            title: 'Change Password',
            error: 'All fields are required',
            success: null
        });
    }

    if (new_password !== confirm_password) {
        return res.render('change_password', {
            title: 'Change Password',
            error: 'New passwords do not match',
            success: null
        });
    }

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);

        const [rows] = await connection.query(
            'SELECT * FROM Account WHERE account_id = ?',
            [req.session.user.account_id]
        );
        if (rows.length === 0) {
            return res.render('change_password', {
                title: 'Change Password',
                error: 'User not found',
                success: null
            });
        }

        const user = rows[0];
        if (user.password !== old_password) {
            return res.render('change_password', {
                title: 'Change Password',
                error: 'Old password is incorrect',
                success: null
            });
        }

        await connection.query(
            'UPDATE Account SET password = ? WHERE account_id = ?',
            [new_password, user.account_id]
        );

        return res.render('change_password', {
            title: 'Change Password',
            error: null,
            success: 'Password changed successfully'
        });
    } catch (e) {
        console.error('Change password error:', e);
        return res.status(500).render('change_password', {
            title: 'Change Password',
            error: 'Server error, please try again later',
            success: null
        });
    } finally {
        if (connection) await connection.end();
    }
});

app.get('/logout', (req, res) => req.session.destroy(() => {res.redirect('/');}));

app.get('/admin', requireAdmin, (req, res) => res.render('admin', { title: 'Admin Panel' }));

app.get('/admin/login', (req, res) => res.render('admin_login', { title: 'Admin Login', error: null }));

// logging in the user 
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

app.get('/api/q1', requireUser, async (req, res) => {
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

app.get('/api/q2', requireUser, async (req, res) => {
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

app.get('/api/q3', requireUser, async (req, res) => {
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

app.get('/api/q4', requireUser, async (req, res) => {
    let connection;
    const sql = `
        SELECT c.city_id, c.name AS city_name, c.popularity AS num_favorites
        FROM CityData c
        JOIN AirQuality a ON c.air_quality_id = a.air_quality_id
        WHERE a.aqi < 100
        GROUP BY c.city_id, c.name
          AND c.popularity > 0
          AND c.popularity >= (
            SELECT AVG(popularity)
            FROM CityData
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

// add a city to user favorites
app.post('/favorite/:city_id', requireUser, async (req, res) => {
    const cityId = Number(req.params.city_id);
    const accountId = req.session.user.account_id;
    const purpose = req.body.purpose || 'general'; // defaults to general

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);
        await connection.beginTransaction(); // beginning transaction here!

        // row locking (exclusive)
        const [rows] = await connection.query('SELECT account_id, city_id FROM FavoriteCity WHERE account_id = ? AND city_id = ? FOR UPDATE',  [accountId, cityId])
        // do the insert 
        await connection.query(
            'INSERT IGNORE INTO FavoriteCity (account_id, city_id, purpose) VALUES (?, ?, ?);',
            [accountId, cityId, purpose]);
        
        await connection.commit();
        res.redirect('back');
    } catch (e) {
        await connection.rollback(); // rollback
        console.error('Add favorite error:', e);
        res.status(500).render('error', {
            message: 'Failed to add favorite city',
            error: e
        });
    } finally {
        if (connection) await connection.end();
    }
});

// removes a city from favorites
app.post('/favorite/:city_id/remove', requireUser, async (req, res) => {
    const cityId = Number(req.params.city_id);
    const accountId = req.session.user.account_id;

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);
        await connection.beginTransaction();
        // locking exclusive
        await connection.query('SELECT city_id, account_id FROM FavoriteCity WHERE account_id = ? AND city_id = ? FOR UPDATE', [accountId, cityId])
        await connection.query(
            'DELETE FROM FavoriteCity WHERE account_id = ? AND city_id = ?;',
            [accountId, cityId]
        );
        await connection.commit();
        res.redirect('back');
    } catch (e) {
        await connection.rollback();
        console.error('Remove favorite error:', e);
        res.status(500).render('error', {
            message: 'Failed to remove favorite city',
            error: e
        });
    } finally {
        if (connection) await connection.end();
    }
});

// gets all the favorite cities
app.get('/favorites', requireUser, async (req, res) => {
    const accountId = req.session.user.account_id;
    const cityId = Number(req.params.city_id);

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);
        await connection.beginTransaction();
        await connection.query('SELECT city_id, account_id FROM FavoriteCity WHERE account_id  = ? AND city_id = ? LOCK IN SHARE MODE',  [accountId, cityId])
        const [rows] = await connection.query(
            `SELECT c.city_id, c.name, c.state_code, c.country_code, c.lat, c.lon, f.created_at, f.purpose
             FROM FavoriteCity f
             JOIN CityData c ON f.city_id = c.city_id
             WHERE f.account_id = ?
             ORDER BY f.created_at DESC;`,
            [accountId]
        );
        await connection.commit();

        res.render('favorites', {
            title: 'My Favorite Cities',
            cities: rows,
            user: req.session.user
        });
    } catch (e) {
        await connection.rollback();
        console.error('Load favorites error:', e);
        res.status(500).render('error', {
            message: 'Failed to load favorite cities',
            error: e
        });
    } finally {
        if (connection) await connection.end();
    }
});

// updates the purpose of the favorite city 
app.post('/favorite/:city_id/purpose', requireUser, async (req, res) => {
    const cityId = Number(req.params.city_id);
    const accountId = req.session.user.account_id;
    const purpose = req.body.purpose || 'general';

    let connection;
    try {
        connection = await mysql.createConnection(dbConfig);
        await connection.beginTransaction();

        await connectionq.query('SELECT city_id, account_id FROM FavoriteCity WHERE account_id = ? AND city_id = ? FOR UPDATE', [accountId, cityId]);
        await connection.query(
            'UPDATE FavoriteCity SET purpose = ? WHERE account_id = ? AND city_id = ?;',
            [purpose, accountId, cityId]
        );
        await connection.commit();
        res.redirect('back');
    } catch (e) {
        await connection.rollback();
        console.error('Update favorite purpose error:', e);
        res.status(500).render('error', {
            message: 'Failed to update favorite purpose',
            error: e
        });
    } finally {
        if (connection) await connection.end();
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));