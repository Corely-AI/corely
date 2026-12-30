import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { WebsiteModule } from "../website";
import { IssuesModule } from "./issues.module";
import { WebsiteSupportChatController } from "./http/website-support-chat.controller";

@Module({
  imports: [DataModule, IssuesModule, WebsiteModule],
  controllers: [WebsiteSupportChatController],
})
export class WebsiteSupportChatModule {}
