import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { LiveGateway } from './live.gateway';

@Module({ imports: [UsersModule], providers: [LiveGateway] })
export class LiveModule {}
