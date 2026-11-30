import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity";
import { TasksModule } from "../tasks/tasks.module";
import { RemoteMcpHttpTransport } from "./adapters/http/remote-mcp-http-transport";

@Module({
  imports: [IdentityModule, TasksModule],
  providers: [RemoteMcpHttpTransport],
})
export class RemoteMcpModule {}
