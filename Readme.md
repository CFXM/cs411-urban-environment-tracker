# Urban Environment Tracker

A full-stack web application for tracking and visualizing urban environmental data, featuring relational database design, advanced SQL logic, and cloud-based deployment.

> Originally developed as a team project for UIUC CS411 (Database Systems).  
> Cloud resources (VM, database, IPs) have been shut down after course completion.

---

## Overview

Urban Environment Tracker is a database-driven web system that allows users to explore environmental indicators (such as weather and air quality) for different cities.  
The project focuses on **end-to-end system design**, including schema modeling, complex SQL queries, stored procedures, triggers, and a functional web interface.

---

## Key Features

- **City-based search** with aggregated environmental statistics
- **Relational database schema** with normalized tables and foreign-key constraints
- **Stored procedures & triggers** for data aggregation and consistency
- **CRUD operations** for city data and user-related entities
- **Web interface** built with server-side rendering
- **Cloud deployment** on Google Cloud Platform (VM + MySQL)

---

## Tech Stack

**Backend**
- Node.js
- MySQL

**Database**
- Relational schema design (3NF)
- Stored Procedures
- Triggers
- Transactions
- Indexing & query optimization

**Frontend**
- EJS templates
- HTML / CSS

**Infrastructure**
- Google Cloud Platform (Compute Engine, Cloud SQL)

---

## Database Design

The database schema includes entities such as:

- `Account`
- `CityData`
- `Weather`
- `AirQuality`
- `CityDataHistory`
- `FavoriteCity`

Designed with:
- Clear primary / foreign key relationships
- Integrity constraints
- Support for analytical queries over time windows

---

## My Contributions

My primary responsibilities on this project included:

- Designing and implementing the relational MySQL database schema
- Developing complex SQL queries, stored procedures, and triggers for data aggregation and integrity
- Implementing backend logic in Node.js for querying and processing environmental data
- Integrating the database layer with the Express-based web application
- Participating in the deployment and integration of the system on Google Cloud Platform

---

## Deployment Notes

This project was previously deployed on Google Cloud Platform for demonstration purposes.  
All cloud resources have since been **intentionally shut down**.

To redeploy locally or on your own cloud environment:
1. Provision a MySQL database
2. Configure environment variables for database credentials
3. Run the Node.js server

---

## Academic Context

- Course: **CS411 – Database Systems**
- Institution: **University of Illinois Urbana-Champaign**
- Project Type: Team-based full-stack database application