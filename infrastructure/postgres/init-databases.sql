SELECT 'CREATE DATABASE accounting_ai_db'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'accounting_ai_db')\gexec