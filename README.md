# 💰 Expense Tracker

A full-stack personal finance application designed to help users track daily expenses, manage monthly budgets and analyze spending patterns through an interactive dashboard.

Built with React, Node.js, Express.js and PostgreSQL, featuring secure authentication, user-specific data isolation and cloud deployment.

## 🌐 Live Demo

**[Launch Expense Tracker](https://expense-tracker-l08a.onrender.com/)**

> Hosted on Render's free tier. The initial request may take up to a minute due to cold starts.

## ✨ Key Features

- **User Authentication:** Secure registration, login and email-based password recovery.
- **Expense Management:** Add, edit, delete, search, filter and sort expenses.
- **Budget Management:** Set monthly budgets and monitor remaining balances.
- **Financial Analytics:** Visualize category-wise expenses and six-month spending trends.
- **CSV Export:** Download monthly expense records.
- **Data Isolation:** Each user can access only their own financial records.
- **Cloud Deployment:** Integrated frontend, backend and managed PostgreSQL database.

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React, Vite, CSS |
| Backend | Node.js, Express.js |
| Database | PostgreSQL |
| Authentication | JWT, bcrypt |
| Email Service | Brevo, Nodemailer |
| Hosting | Render |
| Cloud Database | Neon |
| Version Control | Git, GitHub |

## 🏗️ System Architecture

```text
               User / Browser
                     │
               React Frontend
                     │
                  REST API
                     │
             Node.js + Express
                │         │
           PostgreSQL   Brevo API
              (Neon)   (Email Service)
```

The application follows a RESTful client-server architecture. Express serves the compiled React frontend and manages API requests, authentication, business logic and database operations.

## 🔐 Security Implementation

- JWT-based authentication and protected API routes.
- Password hashing using bcrypt.
- Parameterized SQL queries to prevent SQL injection.
- User-level authorization and data isolation.
- API rate limiting.
- Expiring, single-use password reset tokens.
- Session invalidation after password reset.
- Certificate-verified TLS database connections.
- Least-privilege production database access.
- Environment-based secret management.

## 📂 Project Structure

```text
expense-tracker/
├── frontend/
│   └── src/
├── backend/
│   ├── app.js
│   ├── auth.js
│   ├── db.js
│   ├── monthly.js
│   ├── mailer.js
│   ├── validation.js
│   ├── database-config.js
│   └── schema.sql
├── server.js
├── render.yaml
├── package.json
└── README.md
```

## 🚀 Getting Started

### Prerequisites

- Node.js 24
- npm
- PostgreSQL
- Git

### 1. Clone the repository

```bash
git clone https://github.com/Shravan0002/Expense-tracker.git
cd Expense-tracker
```

### 2. Install dependencies

```bash
npm ci --prefix backend
npm ci --prefix frontend
```

### 3. Configure environment variables

Create a `backend/.env` file using `backend/.env.example` as a reference.

Configure your local PostgreSQL database credentials and generate a secure JWT secret.

Never commit environment variables or credentials to version control.

### 4. Initialize the database

Create a local PostgreSQL development database and configure the required credentials.

```bash
npm run db:setup
```

### 5. Start the application

Start the backend:

```bash
npm start
```

In a separate terminal, start the frontend:

```bash
npm --prefix frontend run dev
```

Open **http://127.0.0.1:5173** in your browser.

## 📡 REST API Endpoints

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Authenticate a user |
| POST | `/api/auth/forgot-password` | Request password reset |
| POST | `/api/auth/reset-password` | Reset password |

### Expenses

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/expenses` | Retrieve expenses |
| GET | `/api/expenses/:id` | Retrieve a specific expense |
| POST | `/api/expenses` | Create an expense |
| PUT | `/api/expenses/:id` | Update an expense |
| DELETE | `/api/expenses/:id` | Delete an expense |

### Budgets and Analytics

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/budgets/:month` | Retrieve monthly budget |
| PUT | `/api/budgets/:month` | Update monthly budget |
| GET | `/api/reports/:month` | Retrieve financial analytics |

## 🧪 Testing

The application includes backend integration tests and frontend tests covering authentication, input validation, expense operations and application behavior.

Run tests against a local development database:

```bash
npm test
npm --prefix frontend test
```

Verify the production build:

```bash
npm run build
```

## ☁️ Production Deployment

| Service | Provider |
|---|---|
| Application Hosting | Render |
| Managed Database | Neon PostgreSQL |
| Transactional Email | Brevo |

The React frontend and Express backend are deployed as a single web service. PostgreSQL connections use verified TLS, while sensitive credentials are managed through environment variables.

## 🧠 Engineering Highlights

- Implemented a relational database schema with foreign key constraints.
- Designed RESTful APIs with server-side input validation.
- Enforced account-level authorization for database operations.
- Used integer paise for accurate client-side financial calculations.
- Implemented SQL-based monthly financial reports.
- Built a secure password recovery mechanism with hashed reset tokens.
- Configured and deployed a production application using cloud infrastructure.

## 📚 Key Learning Outcomes

- Full-stack application development
- REST API design
- Relational database management
- Authentication and authorization
- Backend security practices
- Integration testing
- Cloud deployment and production troubleshooting

## 👨‍💻 Author

**Shravan Mali**

Information Technology Engineering Student  
NMIET | Savitribai Phule Pune University

[GitHub Profile](https://github.com/Shravan0002)

---

Built as a practical full-stack engineering project focused on financial management, security and production deployment.
