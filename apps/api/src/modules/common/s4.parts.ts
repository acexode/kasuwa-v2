import { CommentsController, MembersController, NotesController, TasksController } from '../activities/activities.controller';
import { CommentsService } from '../activities/comments.service';
import { MentionsService } from '../activities/mentions.service';
import { NotesService } from '../activities/notes.service';
import { TasksService } from '../activities/tasks.service';
import { ArticleImageController, FileDownloadController, FilesController } from '../files/files.controller';
import { FilesService } from '../files/files.service';
import { StorageSweepService } from '../files/storage-sweep.service';
import { LayoutsController } from '../layouts/layouts.controller';
import { LayoutsService } from '../layouts/layouts.service';
import { CommandsController, NavigationController } from '../navigation/navigation.controller';
import { CommandsService } from '../navigation/commands.service';
import { NavigationService } from '../navigation/navigation.service';
import { NotificationsController } from '../notifications/notifications.controller';
import { NotificationService } from '../notifications/notifications.service';
import { SetupController } from '../setup/setup.controller';
import { SetupService } from '../setup/setup.service';
import { TimelineController } from '../timeline/timeline.controller';
import { TimelineActivityService } from '../timeline/timeline.service';

export const ActivitiesModuleControllers = [
  LayoutsController, NavigationController, CommandsController, NotesController, TasksController, CommentsController,
  FilesController, FileDownloadController, ArticleImageController, MembersController, NotificationsController, TimelineController, SetupController,
];

export const ActivitiesProviders = [
  LayoutsService, NavigationService, CommandsService, NotesService, TasksService, CommentsService, MentionsService,
  FilesService, StorageSweepService, NotificationService, TimelineActivityService, SetupService,
];
