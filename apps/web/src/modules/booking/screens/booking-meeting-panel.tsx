import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeError } from "@corely/api-client";
import {
  BookingMeetingOutputSchema,
  MEETING_GOOGLE_RESULT_PARAM,
  MEETING_GOOGLE_TICKET_PARAM,
  StartMeetingGoogleConnectionOutputSchema,
  type SaveBookingMeetingInput,
} from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { AppointmentMeetingCard } from "@corely/web-features/modules/meetings/appointment-meeting-card";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export function BookingMeetingPanel({ bookingId }: { bookingId: string }) {
  const copy = useUiCopy("ui.appointment-meeting");
  const location = useLocation();
  const navigate = useNavigate();
  const { activeWorkspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [returnedFromGoogle, setReturnedFromGoogle] = useState(false);
  const [error, setError] = useState<string>();
  const consumed = useRef<string | null>(null);
  const endpoint = `/booking/bookings/${encodeURIComponent(bookingId)}/meeting`;
  const key = ["booking-meeting", activeWorkspaceId, bookingId];
  const proofKey = `corely:google-calendar:${activeWorkspaceId}:${bookingId}`;

  const meeting = useQuery({
    queryKey: key,
    enabled: Boolean(activeWorkspaceId),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.googlePending ? 5000 : false),
    queryFn: async () => BookingMeetingOutputSchema.parse(await apiClient.get(endpoint)),
    retry: (count, failure) => ![403, 404].includes(normalizeError(failure).status) && count < 1,
  });
  const save = useMutation({
    mutationFn: async (input: SaveBookingMeetingInput) =>
      BookingMeetingOutputSchema.parse(await apiClient.put(endpoint, input)),
    onSuccess: async (details) => {
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData(key, details);
      if (!details.googlePending) {
        setEditing(false);
        setReturnedFromGoogle(false);
      }
    },
    onError: (_failure, input) =>
      setError(copy(input.provider === "google_meet" ? "google-save-error" : "save-error")),
  });
  const connect = useMutation({
    mutationFn: async () => {
      const { url, browserProof } = StartMeetingGoogleConnectionOutputSchema.parse(
        await apiClient.post(`${endpoint}/google/start`, {})
      );
      sessionStorage.setItem(proofKey, browserProof);
      window.location.assign(url);
    },
    onError: () => setError(copy("connect-error")),
  });
  const { mutate: complete, isPending: connecting } = useMutation({
    mutationFn: async (input: { ticket: string; browserProof: string }) =>
      BookingMeetingOutputSchema.parse(await apiClient.post(`${endpoint}/google/complete`, input)),
    onMutate: () => queryClient.cancelQueries({ queryKey: key }),
    onSuccess: (details) => queryClient.setQueryData(key, details),
    onError: () => {
      setError(copy("connect-error"));
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });

  useEffect(() => {
    if (!activeWorkspaceId || !location.hash || consumed.current === location.hash) {
      return;
    }
    const params = new URLSearchParams(location.hash.slice(1));
    const ticket = params.get(MEETING_GOOGLE_TICKET_PARAM);
    if (!ticket && !params.has(MEETING_GOOGLE_RESULT_PARAM)) {
      return;
    }
    consumed.current = location.hash;
    const browserProof = sessionStorage.getItem(proofKey);
    sessionStorage.removeItem(proofKey);
    navigate({ pathname: location.pathname, search: location.search, hash: "" }, { replace: true });
    setEditing(true);
    setReturnedFromGoogle(true);
    if (ticket && browserProof) {
      complete({ ticket, browserProof });
    } else {
      setError(copy("connect-error"));
    }
  }, [
    activeWorkspaceId,
    location.hash,
    location.pathname,
    location.search,
    proofKey,
    navigate,
    complete,
    copy,
  ]);

  if (meeting.error && [403, 404].includes(normalizeError(meeting.error).status)) {
    return null;
  }
  if (meeting.isPending) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{copy("meeting")}</CardTitle>
        </CardHeader>
        <CardContent>
          <LoadingSkeleton variant="detail" label={copy("loading")} />
        </CardContent>
      </Card>
    );
  }
  if (!meeting.data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{copy("meeting")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {copy("load-error")}
          </p>
          <Button variant="outline" onClick={() => void meeting.refetch()}>
            {copy("retry")}
          </Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <AppointmentMeetingCard
      details={meeting.data}
      editing={editing}
      setEditing={(open) => {
        setEditing(open);
        if (!open) {
          setReturnedFromGoogle(false);
        }
        setError(undefined);
      }}
      initialMethod={returnedFromGoogle ? "google_meet" : undefined}
      busy={save.isPending || connect.isPending || connecting}
      error={error}
      onSave={(input) => {
        setError(undefined);
        save.mutate(input);
      }}
      onConnectGoogle={() => {
        setError(undefined);
        connect.mutate();
      }}
    />
  );
}
