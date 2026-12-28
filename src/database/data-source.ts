import { existsSync } from 'fs';
import { DataSource } from 'typeorm';
import { validateEnv } from '../config/env';
import { databaseOptions } from './options';

if (existsSync('.env')) process.loadEnvFile('.env');

export default new DataSource(databaseOptions(validateEnv(process.env)));
