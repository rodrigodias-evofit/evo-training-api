import { Global, Module } from '@nestjs/common';
import { InviteAcceptedBus } from './invite-accepted.js';

@Global()
@Module({ providers: [InviteAcceptedBus], exports: [InviteAcceptedBus] })
export class EventsModule {}
