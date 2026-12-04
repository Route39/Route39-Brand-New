import { gql } from "@apollo/client";

export const SCHEDULED_NOTIFICATIONS_QUERY = gql`
  query ScheduledNotifications {
    scheduledNotifications {
      id
      title
      body
      frequency
      audience
      sendTime
      sendDate
      enabled
      lastSentDate
    }
  }
`;

export const SCHEDULED_NOTIFICATION_QUERY = gql`
  query ScheduledNotification($id: ID!) {
    scheduledNotification(id: $id) {
      id
      title
      body
      frequency
      audience
      sendTime
      sendDate
      enabled
    }
  }
`;

export const SAVE_SCHEDULED_NOTIFICATION_MUTATION = gql`
  mutation SaveScheduledNotification($input: SaveScheduledNotificationInput!) {
    saveScheduledNotification(input: $input) {
      id
    }
  }
`;

export const DELETE_SCHEDULED_NOTIFICATION_MUTATION = gql`
  mutation DeleteScheduledNotification($id: ID!) {
    deleteScheduledNotification(id: $id)
  }
`;