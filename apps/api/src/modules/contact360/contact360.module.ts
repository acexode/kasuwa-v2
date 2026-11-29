import { Module } from '@nestjs/common';
import { S4Module } from '../common/s4.module';
import { Contact360Controller } from './contact360.controller';
import { FollowEvents } from './follow.events';
import { FollowService } from './follow.service';
import { ContactProfileService } from './profile.service';

/** W12-B: following records, and the header facts of the Contact 360 page. */
@Module({ imports: [S4Module], controllers: [Contact360Controller], providers: [FollowService, FollowEvents, ContactProfileService] })
export class Contact360Module {}
