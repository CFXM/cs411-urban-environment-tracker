import os
import mysql.connector
import requests
from datetime import datetime
import time
import json
import math
from dotenv import load_dotenv
load_dotenv()

API_KEY = os.environ.get("GOOGLE_API_KEY")

DB_CONFIG = {
    "host": os.environ.get("DB_HOST"),
    "user": os.environ.get("DB_USER"),
    "password": os.environ.get("DB_PASS"),
    "database": os.environ.get("DB_NAME"),
    "port": int(os.environ.get("DB_PORT")),
}

MAX_CITIES = 1000
QPS = 3
TIMEOUT = 10
MAX_RETRIES = 3


def norm(x):
    if x is None:
        return None
    try:
        if isinstance(x, float) and math.isnan(x):
            return None
        return round(float(x), 2)
    except Exception:
        return None


def fetch_weather(lat, lon):
    url = (
        "https://weather.googleapis.com/v1/currentConditions:lookup"
        f"?key={API_KEY}&location.latitude={lat}&location.longitude={lon}"
    )
    for _ in range(MAX_RETRIES):
        try:
            r = requests.get(url, timeout=TIMEOUT)
            if r.status_code == 200:
                return r.json()
        except Exception:
            pass
        time.sleep(1)
    return None


def parse_weather(data):
    if not data:
        return None, None
    temp = data.get("temperature", {}).get("degrees")
    humidity = data.get("relativeHumidity")
    return norm(temp), norm(humidity)

def fetch_aqi(lat, lon):
    url = f"https://airquality.googleapis.com/v1/currentConditions:lookup?key={API_KEY}"
    body = {"location": {"latitude": float(lat), "longitude": float(lon)}}
    headers = {"Content-Type": "application/json"}

    for _ in range(MAX_RETRIES):
        try:
            r = requests.post(url, headers=headers, data=json.dumps(body), timeout=TIMEOUT)
            if r.status_code == 200:
                return r.json()
        except Exception:
            pass
        time.sleep(1)
    return None

def parse_aqi(data):
    if not data:
        return None
    idx = data.get("indexes", [])
    if not idx:
        return None
    uaqi = next((x for x in idx if str(x.get("code", "")).lower() == "uaqi"), idx[0])
    return uaqi.get("aqi")


def main():
    print("Connecting to database...")
    db = mysql.connector.connect(**DB_CONFIG)
    cursor = db.cursor(dictionary=True)

    cursor.execute("SELECT COALESCE(MAX(weather_id), 0) AS max_wid FROM Weather;")
    max_wid = cursor.fetchone()["max_wid"]

    cursor.execute("SELECT COALESCE(MAX(air_quality_id), 0) AS max_aid FROM AirQuality;")
    max_aid = cursor.fetchone()["max_aid"]

    next_weather_id = max_wid + 1
    next_air_quality_id = max_aid + 1

    print(f"Current max weather_id = {max_wid}, next = {next_weather_id}")
    print(f"Current max air_quality_id = {max_aid}, next = {next_air_quality_id}")

    print("Fetching cities...")
    cursor.execute("""
        SELECT city_id, name, lat, lon, updated_at, air_quality_id, weather_id
        FROM CityData
        ORDER BY city_id
        LIMIT %s;
    """, (MAX_CITIES,))
    cities = cursor.fetchall()
    print(f"Found {len(cities)} cities to update.")

    for city in cities:
        city_id = city["city_id"]
        name = city["name"]
        lat = city["lat"]
        lon = city["lon"]
        prev_aqi_id = city["air_quality_id"]
        prev_weather_id = city["weather_id"]
        snapshot_time = datetime.utcnow()

        print(f"\n=== Updating city: {name} (ID={city_id}) ===")

        try:
            cursor.execute("""
                INSERT INTO CityDataHistory (city_id, collected_at, air_quality_id, weather_id)
                VALUES (%s, %s, %s, %s);
            """, (city_id, snapshot_time, prev_aqi_id, prev_weather_id))
            db.commit()
            print(f"  [History] Inserted snapshot: collected_at={snapshot_time}, "
                  f"aqi_id={prev_aqi_id}, weather_id={prev_weather_id}")
        except mysql.connector.Error as e:
            print("  [History] Failed to insert snapshot:", e)

        if lat is None or lon is None:
            print("  [Skip] lat/lon is NULL, skip API calls.")
            continue

        w_json = fetch_weather(lat, lon)
        temp_c, humidity = parse_weather(w_json)

        this_weather_id = next_weather_id
        next_weather_id += 1

        cursor.execute("""
            INSERT INTO Weather (weather_id, updated_at, temp_c, humidity_pct)
            VALUES (%s, %s, %s, %s);
        """, (this_weather_id, datetime.utcnow(), temp_c, humidity))
        db.commit()
        print(f"  [Weather] Inserted id={this_weather_id}, temp={temp_c}, humidity={humidity}")

        aqi_json = fetch_aqi(lat, lon)
        aqi_val = parse_aqi(aqi_json)

        this_aqi_id = next_air_quality_id
        next_air_quality_id += 1

        cursor.execute("""
            INSERT INTO AirQuality (air_quality_id, updated_at, aqi)
            VALUES (%s, %s, %s);
        """, (this_aqi_id, datetime.utcnow(), aqi_val))
        db.commit()
        print(f"  [AirQuality] Inserted id={this_aqi_id}, aqi={aqi_val}")

        cursor.execute("""
            UPDATE CityData
            SET weather_id = %s, air_quality_id = %s, updated_at = %s
            WHERE city_id = %s;
        """, (this_weather_id, this_aqi_id, datetime.utcnow(), city_id))
        db.commit()
        print("  [CityData] Updated with new weather/air_quality_id and updated_at.")

        time.sleep(1.0 / QPS)

    cursor.close()
    db.close()
    print("\nAll cities updated successfully!")


if __name__ == "__main__":
    main()
